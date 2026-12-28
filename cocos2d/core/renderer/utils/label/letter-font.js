/****************************************************************************
 Copyright (c) 2018 Xiamen Yaji Software Co., Ltd.
 Copyright (c) 2022 SmallMain

 CHAR atlas reuse, multi-atlas, and multi-texture batching ported from
 Cocos Enhance Kit. Layout comes from the TTF assembler, so CHAR labels match
 CacheMode.NONE; only the drawing is split into cached glyphs.
 ****************************************************************************/

import WebglBmfontAssembler from '../../webgl/assemblers/label/2d/bmfont';
import { vfmtPosUvColorTexId } from '../../webgl/vertex-format';
import TTFAssembler from './ttf';

const Label = require('../../../components/CCLabel');
const textUtils = require('../../../utils/text-utils');
const macro = require('../../../platform/CCMacro');
const RenderTexture = require('../../../assets/CCRenderTexture');
const { ensureCharMultiReady } = require('../../../sp/multi-effect');

const FontLetterDefinition = cc.BitmapFont.FontLetterDefinition;
const FontAtlas = cc.BitmapFont.FontAtlas;

const space = 0;
const bleed = 2;
const _invisibleAlpha = (1 / 255).toFixed(3);
const ITALIC_SLOPE = Math.tan(12 * Math.PI / 180);
const DESCENT_RATIO = 0.3;
const SOLID_SIZE = 4;
const MAX_ADVANCE_CACHE = 8192;

// One entry per drawn glyph: surrogate pairs, combining marks, emoji modifiers and ZWJ sequences stay together.
const _clusterRex = /(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^])(?:[\u0300-\u036F\u0E31\u0E34-\u0E3A\u0E47-\u0E4E\u20D0-\u20FF\uFE00-\uFE0F]|\uD83C[\uDFFB-\uDFFF]|\u200D(?:[\uD800-\uDBFF][\uDC00-\uDFFF]|[^]))*/g;
const _blankRex = /^[\s\u200B-\u200F\uFEFF]*$/;
const _ideographRex = /^[\u3400-\u9FFF]$/;

function toCSSColor (color, alpha) {
    return `rgba(${color.r}, ${color.g}, ${color.b}, ${alpha})`;
}

function toRGB (color) {
    return color._val & 0xffffff;
}

/**
 * Glyph styles of a label, from back to front. Every layer is drawn for the whole label before the
 * next one, otherwise the outline of a glyph would cover the fill of the glyph before it.
 *
 * Within a layer the drawing order is: shadow cast by `shadowOf`, outline, shadow cast by the fill, fill.
 */
function createLayers (layout) {
    const { color, outline, shadow } = layout;
    const fillKey = 'f' + toRGB(color);
    const strokeKey = outline ? `s${outline.width},${outline.color._val}` : '';
    const layers = [];

    if (shadow) {
        const shadowKey = `d${shadow.blur},${shadow.x},${shadow.y},${shadow.color._val}`;
        if (!outline) {
            // Native canvases draw the casting text together with its shadow, so its color matters there.
            const casterKey = CC_NATIVERENDERER ? fillKey : 'f';
            layers.push({ key: shadowKey + casterKey, background: shadow.color, shadowOf: 'fill' });
        }
        else if (toRGB(shadow.color) === toRGB(outline.color)) {
            // Overlaps of the same color are invisible, one layer is enough.
            layers.push({ key: shadowKey + strokeKey + '+', background: outline.color, shadowOf: 'stroke', stroke: true });
        }
        else {
            const fillShadow = !CC_NATIVERENDERER && layout.lines.length === 1;
            layers.push({ key: shadowKey + strokeKey, background: shadow.color, shadowOf: 'stroke' });
            layers.push({
                key: strokeKey + (fillShadow ? shadowKey : ''),
                background: outline.color,
                stroke: true,
                fillShadow,
            });
        }
    }
    else if (outline) {
        layers.push({ key: strokeKey, background: outline.color, stroke: true });
    }
    layers.push({ key: fillKey, background: color, fill: true });

    for (const layer of layers) {
        layer.hash = `|${layout.fontDesc}|${layer.key}`;
    }
    return layers;
}

function createSolidLayer (layout) {
    const key = 'u' + toRGB(layout.color);
    return { key, hash: '|' + key, background: layout.color, solid: true };
}

function LetterTexture (char, layer, layout) {
    this._texture = null;
    this._layer = layer;
    this._layout = layout;
    this._char = char;
    this._hash = char + layer.hash;
    this._data = null;
    this._canvas = null;
    this._context = null;
    this._width = 0;
    this._height = 0;
    // Pen position inside the glyph, bleed excluded.
    this._originX = 0;
    this._originY = 0;
}

LetterTexture.prototype = {
    constructor: LetterTexture,

    updateRenderData () {
        this._updateProperties();
        this._updateTexture();
    },
    _updateProperties () {
        this._texture = new cc.Texture2D();
        this._data = Label._canvasPool.get();
        this._canvas = this._data.canvas;
        this._context = this._data.context;

        if (this._layer.solid) {
            this._width = this._height = SOLID_SIZE;
        }
        else {
            this._measure();
        }
        this._width += bleed;
        this._height += bleed;

        if (this._canvas.width !== this._width) {
            this._canvas.width = this._width;
        }

        if (this._canvas.height !== this._height) {
            this._canvas.height = this._height;
        }

        this._texture.initWithElement(this._canvas);
    },
    _measure () {
        const { fontDesc, fontSize, italic, outline, shadow } = this._layout;
        const layer = this._layer;

        this._context.font = fontDesc;
        this._context.textAlign = 'left';
        const metrics = this._context.measureText(this._char);
        let left = 0, right = metrics.width, ascent = fontSize, descent = fontSize * DESCENT_RATIO;
        if (metrics.actualBoundingBoxRight !== undefined) {
            left = Math.max(left, metrics.actualBoundingBoxLeft);
            right = Math.max(right, metrics.actualBoundingBoxRight);
            ascent = Math.max(ascent, metrics.actualBoundingBoxAscent);
            descent = Math.max(descent, metrics.actualBoundingBoxDescent);
        }
        else if (italic) {
            left += descent * ITALIC_SLOPE;
            right += ascent * ITALIC_SLOPE;
        }

        // 1px for antialiasing
        const pad = 1 + (outline && !layer.fill ? outline.width : 0);
        let shadowLeft = 0, shadowRight = 0, shadowTop = 0, shadowBottom = 0;
        if (shadow && (layer.shadowOf || layer.fillShadow)) {
            const spread = shadow.blur * 1.5;
            shadowLeft = Math.max(0, spread - shadow.x);
            shadowRight = Math.max(0, spread + shadow.x);
            shadowTop = Math.max(0, spread - shadow.y);
            shadowBottom = Math.max(0, spread + shadow.y);
        }

        this._originX = Math.ceil(left + pad + shadowLeft);
        this._originY = Math.ceil(ascent + pad + shadowTop);
        this._width = this._originX + Math.ceil(right + pad + shadowRight);
        this._height = this._originY + Math.ceil(descent + pad + shadowBottom);
    },
    _updateTexture () {
        const context = this._context,
            layer = this._layer,
            { fontDesc, fontSize, color, outline } = this._layout,
            width = this._canvas.width,
            height = this._canvas.height;

        context.clearRect(0, 0, width, height);
        // Fill the transparent area with the glyph's color to avoid black edges.
        context.fillStyle = toCSSColor(layer.background, layer.solid ? 1 : _invisibleAlpha);
        context.fillRect(0, 0, width, height);

        if (!layer.solid) {
            const x = this._originX + bleed / 2;
            const y = this._originY + bleed / 2 + fontSize * textUtils.BASELINE_OFFSET;

            context.font = fontDesc;
            context.textAlign = 'left';
            context.lineJoin = 'round';
            context.fillStyle = toCSSColor(color, 1);
            if (outline) {
                context.strokeStyle = toCSSColor(outline.color, outline.color.a / 255);
                context.lineWidth = outline.width * 2;
            }

            if (layer.shadowOf) {
                this._drawShadow(x, y, layer.shadowOf === 'stroke');
            }
            if (layer.stroke) {
                context.strokeText(this._char, x, y);
                if (!CC_NATIVERENDERER && outline.width > 1 && outline.color.a === 255) {
                    this._clearInside(x, y);
                }
            }
            if (layer.fillShadow) {
                this._drawShadow(x, y, false);
            }
            if (layer.fill) {
                context.fillText(this._char, x, y);
            }
        }

        this._texture.handleLoadedTexture();
    },
    // The fill layer covers the inside of the outline. Leave it empty, so that the outline
    // does not shine through the fill when the node is translucent.
    _clearInside (x, y) {
        const context = this._context;
        context.globalCompositeOperation = 'destination-out';
        context.fillText(this._char, x, y);
        context.globalCompositeOperation = 'source-over';
        // Keep 1px below the antialiased edge of the fill.
        context.lineWidth = 2;
        context.strokeText(this._char, x, y);
    },
    _drawShadow (x, y, isStroke) {
        const context = this._context;
        const shadow = this._layout.shadow;
        // Keep the casting text outside of the canvas, only its shadow belongs to this layer.
        // Native canvases may skip text that is out of bounds. The layers above cover the text there.
        const distance = CC_NATIVERENDERER ? 0 : this._canvas.width * 2;

        context.shadowColor = toCSSColor(shadow.color, shadow.color.a / 255);
        context.shadowBlur = shadow.blur;
        context.shadowOffsetX = shadow.x + distance;
        context.shadowOffsetY = shadow.y;
        if (isStroke) {
            context.strokeText(this._char, x - distance, y);
        }
        else {
            context.fillText(this._char, x - distance, y);
        }
        context.shadowColor = 'transparent';
    },

    applyTo (letter) {
        letter._hash = this._hash;
        letter.w = this._width - bleed;
        letter.h = this._height - bleed;
        letter.originX = this._originX;
        letter.originY = this._originY;
    },

    destroy () {
        this._texture._packable = false;
        this._texture.destroy();
        this._texture = null;
        Label._canvasPool.put(this._data);
        this._data = null;
    },

};
function LetterAtlas (atlases, width, height) {
    let texture = new RenderTexture();
    texture.initWithSize(width, height);
    texture.update();

    this._atlases = atlases;
    this._texture = texture;
    this._id = 0;
    this._tmpId = -1;

    this._x = space;
    this._y = space;
    this._nexty = space;

    this.frees = [];
    this.waitCleans = [];

    this._width = width;
    this._height = height;
}

cc.js.mixin(LetterAtlas.prototype, {
    insertLetterTexture (letterTexture) {
        let texture = letterTexture._texture;
        let width = texture.width, height = texture.height;

        if (this.frees.length > 0) {
            let score = Number.MAX_VALUE;
            let areaFit = 0;
            let original = null;
            let originalIndex = 0;

            for (let i = 0; i < this.frees.length; i++) {
                const freeLetter = this.frees[i];
                if (freeLetter._width === width && freeLetter._height === height) {
                    areaFit = freeLetter._width * freeLetter._height - width * height;
                    if (areaFit < score) {
                        original = freeLetter;
                        originalIndex = i;
                        score = areaFit;
                    }
                }
            }

            if (original) {
                letterTexture.applyTo(original);

                this._texture.drawTextureAt(texture, original.u - bleed / 2, original.v - bleed / 2);
                this._dirty = true;
                this.removeFreeLetter(originalIndex);
                this._atlases._fontDefDictionary.addLetterDefinitions(letterTexture._hash, original);
                return original;
            }
        }

        const oldx = this._x, oldy = this._y, oldnexty = this._nexty;

        if ((this._x + width + space) > this._width) {
            this._x = space;
            this._y = this._nexty;
        }

        if ((this._y + height) > this._nexty) {
            this._nexty = this._y + height + space;
        }

        if (this._nexty > this._height) {
            this._x = oldx;
            this._y = oldy;
            this._nexty = oldnexty;

            if (this.waitCleans.length > 0) {
                for (const letter of this.waitCleans) {
                    letter._inCleans = false;
                    if (letter.ref === 0) {
                        delete this._atlases._fontDefDictionary._letterDefinitions[letter._hash];
                        this.frees.push(letter);
                    }
                }
                this.waitCleans.length = 0;
                return this.insertLetterTexture(letterTexture);
            }
            return null;
        }

        this._texture.drawTextureAt(texture, this._x, this._y);
        this._dirty = true;

        let letter = new FontLetterDefinition();
        letter.u = this._x + bleed / 2;
        letter.v = this._y + bleed / 2;
        letter.texture = this._texture;
        letter.atlas = this;
        letter.ref = 0;
        letter.valid = true;
        letter._inCleans = false;
        letter._width = width;
        letter._height = height;
        letterTexture.applyTo(letter);
        this._x += width + space;
        this._atlases._fontDefDictionary.addLetterDefinitions(letterTexture._hash, letter);
        return letter;
    },

    removeFreeLetter (index) {
        const temp2 = this.frees[this.frees.length - 1];
        this.frees[index] = temp2;
        this.frees.pop();
    },

    update () {
        if (!this._dirty) return;
        this._texture.update();
        this._dirty = false;
    },

    reset () {
        this._x = space;
        this._y = space;
        this._nexty = space;

        const defs = this._atlases._fontDefDictionary._letterDefinitions;
        for (const key in defs) {
            const def = defs[key];
            if (def.atlas === this) {
                delete defs[key];
            }
        }

        this.frees.length = 0;
        this.waitCleans.length = 0;
    },

    destroy () {
        this.reset();
        const handler = this._atlases.material && this._atlases.material.getMultiHandler();
        if (handler) {
            handler.removeTexture(this._texture);
        }
        this._texture.destroy();
        this._texture = null;
    },
});

class LetterAtlases {
    constructor () {
        this.atlases = [];
        this.material = null;
        this.fakeMaterial = { material: null };
        this._fontDefDictionary = new FontAtlas(null);

        if (ensureCharMultiReady()) {
            const handler = new cc.sp.MultiHandler();
            this.material = handler.material;
            this.fakeMaterial.material = this.material;
        }

        cc.director.on(cc.Director.EVENT_BEFORE_SCENE_LAUNCH, this.beforeSceneLoad, this);
    }

    insertLetterTexture (letterTexture) {
        for (const atlas of this.atlases) {
            const letter = atlas.insertLetterTexture(letterTexture);
            if (letter) {
                return letter;
            }
        }

        if (this.atlases.length >= 8) {
            return null;
        }

        const atlas = new LetterAtlas(this, _atlasWidth, _atlasHeight);
        const len = this.atlases.push(atlas);
        atlas._id = len - 1;
        if (this.material) {
            const handler = this.material.getMultiHandler();
            handler.setTexture(atlas._id, atlas._texture);
            if (!CC_EDITOR && cc.sp.charAtlasAutoBatchCount >= len) {
                cc.sp.multiBatcher.requsetMaterial(atlas._texture);
            }
        }
        return atlas.insertLetterTexture(letterTexture);
    }

    deleteLetter (letter) {
        letter.ref--;
        if (letter.ref === 0 && !letter._inCleans) {
            letter._inCleans = true;
            letter.atlas.waitCleans.push(letter);
        }
    }

    update () {
        for (const atlas of this.atlases) {
            atlas.update();
        }
    }

    reset () {
        this._fontDefDictionary.clear();
        for (const atlas of this.atlases) {
            atlas.reset();
        }
    }

    destroy () {
        this._fontDefDictionary.clear();
        for (const atlas of this.atlases) {
            atlas.destroy();
        }
        this.atlases.length = 0;
    }

    beforeSceneLoad () {
        if (cc.sp.charAtlasAutoResetBeforeSceneLoad) {
            this.clearAllCache();
        }
    }

    clearAllCache () {
        this.reset();
    }

    getTexture () {
        if (!_emptyTexture) {
            _emptyTexture = new RenderTexture();
            _emptyTexture.initWithSize(_atlasWidth, _atlasHeight);
            _emptyTexture.update();
        }
        return _emptyTexture;
    }

    getLetter (key) {
        return this._fontDefDictionary._letterDefinitions[key];
    }

    /**
     * Get the cached glyph, drawing it on first use, and reference it for the assembler being updated.
     * Returns null if all atlases are full.
     */
    requestLetter (char, layer, layout) {
        let letter = this.getLetter(char + layer.hash);
        if (!letter) {
            const temp = new LetterTexture(char, layer, layout);
            temp.updateRenderData();
            letter = this.insertLetterTexture(temp);
            temp.destroy();
        }

        if (letter) {
            letter.ref++;
            _assembler._letterRefs.push(letter);
            this.checkMaterialAndUpdateTexId(letter);
        }

        return letter;
    }
    checkMaterialAndUpdateTexId (letter) {
        const atlas = letter.atlas;
        const comp = _assembler._renderComp;

        if (!this.material) {
            return;
        }

        if (!_usedMaterial) {
            comp._rememberMaterialBeforeChar && comp._rememberMaterialBeforeChar();
            comp.setMaterial(0, this.material);
            _usedMaterial = comp._materials[0];
        }

        if (_needCheckMaterial) {
            _needCheckMaterial = false;
            if (!_usedMaterial || _usedMaterial.material !== this.material) {
                comp._rememberMaterialBeforeChar && comp._rememberMaterialBeforeChar();
                comp.setMaterial(0, this.material);
                _usedMaterial = comp._materials[0];
            }
        }

        if (_usedMaterial.material !== this.material && atlas._tmpId === -1) {
            const handler = _usedMaterial.material.getMultiHandler && _usedMaterial.material.getMultiHandler();
            if (handler) {
                const index = handler.getIndex(atlas._texture.getImpl());
                if (index !== -1) {
                    atlas._tmpId = index;
                    return;
                }
            }

            comp._rememberMaterialBeforeChar && comp._rememberMaterialBeforeChar();
            comp.setMaterial(0, this.material);
            _usedMaterial = this.fakeMaterial;
        }
    }
}

// Glyph advances and kerning, grouped by font.
let _advances = {};
let _advanceCount = 0;

function getAdvances (fontDesc) {
    if (_advanceCount > MAX_ADVANCE_CACHE) {
        _advances = {};
        _advanceCount = 0;
    }
    return _advances[fontDesc] || (_advances[fontDesc] = Object.create(null));
}

function getAdvance (context, advances, text) {
    let advance = advances[text];
    if (advance === undefined) {
        const metrics = context.measureText(text);
        advance = advances[text] = metrics && metrics.width || 0;
        _advanceCount++;
    }
    return advance;
}

function getKerning (context, advances, prev, char) {
    // CJK ideographs have no kerning, do not measure every pair of them.
    if (_ideographRex.test(prev) || _ideographRex.test(char)) return 0;
    return getAdvance(context, advances, prev + char)
        - getAdvance(context, advances, prev)
        - getAdvance(context, advances, char);
}
let _shareAtlas = null;
let _atlasWidth = 2048;
let _atlasHeight = 2048;
let _usedMaterial = null;
let _needCheckMaterial = false;
let _assembler = null;
let _emptyTexture = null;
let _measureData = null;
// Only the layout methods are used. They keep no state on the instance, so skip the constructor,
// which would allocate render data and a native assembler.
const _layouter = Object.create(TTFAssembler.prototype);
// Glyph quads of the label being updated, in canvas pixels.
const _quads = [];
export default class LetterFontAssembler extends WebglBmfontAssembler {
    constructor () {
        super();
        this._letterRefs = [];
    }

    initData () {
        let data = this._renderData;
        data.createFlexData(0, this.verticesCount, this.indicesCount, this.getVfmt());
    }

    getVfmt () {
        return vfmtPosUvColorTexId;
    }

    getBuffer () {
        return cc.renderer._handle.getBuffer('mesh', this.getVfmt());
    }

    _getAssemblerData () {
        if (!_shareAtlas) {
            _shareAtlas = new LetterAtlases();
            cc.Label._shareAtlas = _shareAtlas;
        }

        return _shareAtlas.getTexture();
    }

    updateRenderData (comp) {
        if (!comp._vertsDirty) return;
        if (!_shareAtlas) {
            this._getAssemblerData();
        }
        if (!_measureData) {
            _measureData = Label._canvasPool.get();
        }

        const layout = _layouter.computeLayout(comp, _measureData);
        comp._actualFontSize = layout.actualFontSize;
        comp.node.setContentSize(layout.nodeWidth, layout.nodeHeight);

        _assembler = this;
        _usedMaterial = comp._materials[0];
        _needCheckMaterial = true;
        for (const atlas of _shareAtlas.atlases) {
            atlas._tmpId = -1;
        }
        this._recycleLetterRef();

        this._collectQuads(layout);
        this._writeQuads(comp, layout);
        this.updateWorldVerts(comp);

        comp._vertsDirty = false;
        _quads.length = 0;
        _usedMaterial = null;
        _assembler = null;
    }

    _collectQuads (layout) {
        _quads.length = 0;

        const glyphs = [];
        const underlines = [];
        this._placeGlyphs(layout, glyphs, underlines);

        const layers = createLayers(layout);
        for (let i = 0; i < layers.length; i++) {
            const layer = layers[i];
            // The underline is above the shadow and below the text.
            if (underlines.length > 0 && !(layer.shadowOf && !layer.stroke)) {
                this._addUnderlines(layout, underlines);
                underlines.length = 0;
            }
            for (let j = 0; j < glyphs.length; j++) {
                const { char, x, y } = glyphs[j];
                const letter = _shareAtlas.requestLetter(char, layer, layout);
                if (!letter) continue;
                const left = x - letter.originX;
                const top = y - letter.originY;
                this._addQuad(layout, letter, left, top, left + letter.w, top + letter.h, 1);
            }
        }
    }

    _placeGlyphs (layout, glyphs, underlines) {
        const { fontDesc, hAlign, lines, underline } = layout;
        const context = _measureData.context;
        const advances = getAdvances(fontDesc);
        // The baseline offset is part of the drawn glyph.
        const startY = layout.startY - layout.fontSize * textUtils.BASELINE_OFFSET;
        context.font = fontDesc;

        for (let i = 0; i < lines.length; i++) {
            const chars = lines[i].match(_clusterRex);
            if (!chars) continue;

            const first = glyphs.length;
            const baseline = startY + i * layout.lineHeight;
            let width = 0;
            for (let j = 0; j < chars.length; j++) {
                const char = chars[j];
                if (j > 0) {
                    width += getKerning(context, advances, chars[j - 1], char);
                }
                if (!_blankRex.test(char)) {
                    glyphs.push({ char, x: width, y: Math.round(baseline) });
                }
                width += getAdvance(context, advances, char);
            }

            let lineX = layout.startX;
            if (hAlign === macro.TextAlignment.RIGHT) {
                lineX -= width;
            }
            else if (hAlign === macro.TextAlignment.CENTER) {
                lineX -= width / 2;
            }
            // Glyphs are drawn on whole pixels, keep them there to stay sharp.
            for (let j = first; j < glyphs.length; j++) {
                glyphs[j].x = Math.round(lineX + glyphs[j].x);
            }

            if (underline) {
                const top = layout.startY + i * layout.lineHeight + underline.offset;
                underlines.push({ left: lineX, right: lineX + width, top, bottom: top + underline.thickness });
            }
        }
    }

    _addUnderlines (layout, underlines) {
        const letter = _shareAtlas.requestLetter('', createSolidLayer(layout), layout);
        if (!letter) return;
        for (const { left, right, top, bottom } of underlines) {
            this._addQuad(layout, letter, left, top, right, bottom, 0);
        }
    }

    // `uvScale` is 1 for glyphs. 0 stretches the center of a solid cell over the quad.
    _addQuad (layout, letter, left, top, right, bottom, uvScale) {
        // CacheMode.NONE cuts everything outside of the label's canvas.
        const l = Math.max(left, 0),
            t = Math.max(top, 0),
            r = Math.min(right, layout.canvasWidth),
            b = Math.min(bottom, layout.canvasHeight);
        if (l >= r || t >= b) return;

        const u = uvScale ? letter.u - left : letter.u + letter.w / 2;
        const v = uvScale ? letter.v - top : letter.v + letter.h / 2;
        _quads.push({
            letter, l, t, r, b,
            ul: u + l * uvScale,
            ur: u + r * uvScale,
            vt: v + t * uvScale,
            vb: v + b * uvScale,
        });
    }

    _writeQuads (comp, layout) {
        const count = _quads.length;
        this._reserveQuads(comp, count);
        this.verticesCount = count * 4;
        this.indicesCount = count * 6;

        const { scale, canvasWidth, canvasHeight } = layout;
        const anchor = _layouter._getCanvasAnchor(comp, canvasWidth / scale, canvasHeight / scale);
        const verts = this._renderData.vDatas[0];
        const uintVerts = this._renderData.uintVDatas[0];
        const color = this._getColor(comp);
        const { floatsPerVert, uvOffset, colorOffset } = this;

        let offset = 0;
        for (let i = 0; i < count; i++) {
            const { letter, l, t, r, b, ul, ur, vt, vb } = _quads[i];
            this.appendVerts(
                comp, offset,
                l / scale - anchor.x,
                r / scale - anchor.x,
                (canvasHeight - b) / scale - anchor.y,
                (canvasHeight - t) / scale - anchor.y,
                letter
            );

            // left bottom, right bottom, left top, right top
            for (let j = 0; j < 4; j++) {
                verts[offset + uvOffset] = (j & 1 ? ur : ul) / _atlasWidth;
                verts[offset + uvOffset + 1] = (j & 2 ? vt : vb) / _atlasHeight;
                uintVerts[offset + colorOffset] = color;
                offset += floatsPerVert;
            }
        }
    }
    _recycleLetterRef () {
        if (!_shareAtlas) return;
        for (const letter of this._letterRefs) {
            _shareAtlas.deleteLetter(letter);
        }
        this._letterRefs.length = 0;
    }

    _resetAssemblerData (assemblerData) {
        if (this._letterRefs.length !== 0) {
            this._recycleLetterRef();
        }
    }

    appendVerts (comp, offset, l, r, b, t, letter) {
        super.appendVerts(comp, offset, l, r, b, t, letter);

        const renderData = this._renderData;
        const verts = renderData.vDatas[0];
        const floatsPerVert = this.floatsPerVert;
        let texIdOffset = offset + this.texIdOffset;
        let id = 0;
        if (letter && letter.atlas) {
            id = (!_usedMaterial || !_shareAtlas || !_shareAtlas.material)
                ? letter.atlas._id
                : (_usedMaterial.material !== _shareAtlas.material ? letter.atlas._tmpId : letter.atlas._id);
        }

        verts[texIdOffset] = id;
        texIdOffset += floatsPerVert;
        verts[texIdOffset] = id;
        texIdOffset += floatsPerVert;
        verts[texIdOffset] = id;
        texIdOffset += floatsPerVert;
        verts[texIdOffset] = id;
    }
}

LetterFontAssembler.prototype.floatsPerVert = 6;
LetterFontAssembler.prototype.texIdOffset = 5;
LetterFontAssembler.prototype.isMulti = true;
