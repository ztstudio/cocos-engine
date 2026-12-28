/****************************************************************************
 Copyright (c) 2017-2018 Xiamen Yaji Software Co., Ltd.

 https://www.cocos.com/

 Permission is hereby granted, free of charge, to any person obtaining a copy
 of this software and associated engine source code (the "Software"), a limited,
 worldwide, royalty-free, non-assignable, revocable and non-exclusive license
 to use Cocos Creator solely to develop games on your target platforms. You shall
 not use Cocos Creator software for developing other software or tools that's
 used for developing games. You are not granted to publish, distribute,
 sublicense, and/or sell copies of Cocos Creator.

 The software or tools in this License Agreement are licensed, not sold.
 Xiamen Yaji Software Co., Ltd. reserves all rights not expressly granted to you.

 THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
 THE SOFTWARE.
 ****************************************************************************/

import Assembler2D from '../../assembler-2d';

let textUtils = require('../../../utils/text-utils');
const macro = require('../../../platform/CCMacro');
const Label = require('../../../components/CCLabel');
const LabelOutline = require('../../../components/CCLabelOutline');
const LabelShadow = require('../../../components/CCLabelShadow');
const Overflow = Label.Overflow;
const deleteFromDynamicAtlas = require('../utils').deleteFromDynamicAtlas;
const getFontFamily = require('../utils').getFontFamily;

const _invisibleAlpha = (1 / 255).toFixed(3);
const MAX_SIZE = 2048;

let _context = null;
let _canvas = null;
let _texture = null;

let _fontDesc = '';
let _string = '';
let _fontSize = 0;
let _drawFontSize = 0;
let _splitedStrings = [];
let _canvasSize = cc.Size.ZERO;
let _lineHeight = 0;
let _hAlign = 0;
let _vAlign = 0;
let _color = null;
let _fontFamily = '';
let _overflow = Overflow.NONE;
let _isWrapText = false;
let _premultiply = false;
let _isRetina = false;
let _retinaScale = 1;

// outline
let _outlineComp = null;
let _outlineColor = cc.Color.WHITE;

// shadow
let _shadowComp = null;
let _shadowColor = cc.Color.BLACK;

let _canvasPadding = cc.rect();
let _contentSizeExtend = cc.Size.ZERO;
let _nodeContentSize = cc.Size.ZERO;

let _enableBold = false;
let _enableItalic = false;
let _enableUnderline = false;
let _underlineThickness = 0;

let _drawUnderlinePos = cc.Vec2.ZERO;
let _drawUnderlineWidth = 0;

let _sharedLabelData;

const Alignment = [
    'left', // macro.TextAlignment.LEFT
    'center', // macro.TextAlignment.CENTER
    'right' // macro.TextAlignment.RIGHT
];

// Canvas sizes are integers: browsers truncate the assigned value, the native canvas rounds it up.
function toCanvasPixels (value) {
    return CC_NATIVERENDERER ? Math.ceil(value) : Math.floor(value);
}

export default class TTFAssembler extends Assembler2D {
    _getAssemblerData () {
        _sharedLabelData = Label._canvasPool.get();
        _sharedLabelData.canvas.width = _sharedLabelData.canvas.height = 1;
        return _sharedLabelData;
    }

    _resetAssemblerData (assemblerData) {
        if (assemblerData) {
            Label._canvasPool.put(assemblerData);
        }
    }

    updateRenderData (comp) {
        super.updateRenderData(comp);
        
        if (!comp._vertsDirty) return;

        this._updateProperties(comp, comp._assemblerData);
        this._calculateLabelFont();
        this._updateLabelDimensions();
        this._updateTexture(comp);
        this._calDynamicAtlas(comp);

        if (_isRetina) {
            _fontSize /= _retinaScale;
            _nodeContentSize.width /= _retinaScale;
            _nodeContentSize.height /= _retinaScale;
        }

        comp._actualFontSize = _fontSize;
        comp.node.setContentSize(_nodeContentSize);

        this.updateVerts(comp);

        comp._vertsDirty = false;

        _context = null;
        _canvas = null;
        _texture = null;
    }

    /**
     * Lay the label out without drawing it. The CHAR assembler places its glyphs with this result,
     * so both cache modes share line breaking, shrinking, alignment and node size.
     * All values except `nodeWidth`, `nodeHeight` and `actualFontSize` are in canvas pixels.
     */
    computeLayout (comp, canvasData) {
        this._updateProperties(comp, canvasData);
        this._calculateLabelFont();
        this._clampCanvasSize();

        const scale = this.getTTFTextureSizeScale();
        const start = this._calculateFillTextStartPosition();
        const layout = {
            scale,
            lines: _splitedStrings,
            fontDesc: _fontDesc,
            fontSize: _fontSize,
            italic: _enableItalic,
            color: _color,
            hAlign: _hAlign,
            startX: start.x,
            startY: start.y,
            lineHeight: this._getLineHeight(),
            canvasWidth: toCanvasPixels(_canvasSize.width),
            canvasHeight: toCanvasPixels(_canvasSize.height),
            nodeWidth: _nodeContentSize.width / scale,
            nodeHeight: _nodeContentSize.height / scale,
            actualFontSize: _fontSize / scale,
            outline: null,
            shadow: null,
            underline: null,
        };
        if (_outlineComp) {
            layout.outline = {
                color: _outlineComp.color,
                width: _outlineComp.width * scale,
            };
        }
        if (_shadowComp) {
            layout.shadow = {
                color: _shadowComp.color,
                blur: _shadowComp.blur * scale,
                x: _shadowComp.offset.x * scale,
                y: -_shadowComp.offset.y * scale,
            };
        }
        if (_enableUnderline) {
            layout.underline = {
                offset: _drawFontSize / 8,
                thickness: _underlineThickness,
            };
        }

        _context = null;
        _canvas = null;
        _texture = null;
        return layout;
    }

    /**
     * Distance from the canvas's bottom left corner to the node's anchor, in node units.
     */
    _getCanvasAnchor (comp, canvasWidth, canvasHeight) {
        let node = comp.node,
            appx = node.anchorX * node.width,
            appy = node.anchorY * node.height;

        let shadow = LabelShadow && comp.getComponent(LabelShadow);
        if (shadow && shadow._enabled) {
            // adapt size changed caused by shadow
            let offsetX = (canvasWidth - node.width) / 2;
            let offsetY = (canvasHeight - node.height) / 2;

            let shadowOffset = shadow.offset;
            if (-shadowOffset.x > offsetX) {
                // expand to left
                appx += (canvasWidth - node.width);
            }
            else if (offsetX > shadowOffset.x) {
                // expand to left and right
                appx += (offsetX - shadowOffset.x);
            }
            else {
                // expand to right, no need to change render position
            }

            if (-shadowOffset.y > offsetY) {
                // expand to top
                appy += (canvasHeight - node.height);
            }
            else if (offsetY > shadowOffset.y) {
                // expand to top and bottom
                appy += (offsetY - shadowOffset.y);
            }
            else {
                // expand to bottom, no need to change render position
            }
        }

        return cc.v2(appx, appy);
    }

    getTTFTextureSizeScale () {
        return _isRetina ? _retinaScale : 1;
    }

    updateVerts () {
    }

    _updatePaddingRect () {
        let top = 0, bottom = 0, left = 0, right = 0;
        let outlineWidth = 0;
        _contentSizeExtend.width = _contentSizeExtend.height = 0;
        if (_outlineComp) {
            outlineWidth = _outlineComp.width;
            if (_isRetina) {
                outlineWidth *= _retinaScale;
            }
            top = bottom = left = right = outlineWidth;
            _contentSizeExtend.width = _contentSizeExtend.height = outlineWidth * 2;
        }
        if (_shadowComp) {
            let shadowBlur = _shadowComp.blur;
            let shadowOffsetX = _shadowComp._offset.x;
            let shadowOffsetY = _shadowComp._offset.y;
            if (_isRetina) {
                shadowBlur *= _retinaScale;
                shadowOffsetX *= _retinaScale;
                shadowOffsetY *= _retinaScale;
            }
            let shadowWidth = shadowBlur + outlineWidth;
            left = Math.max(left, -shadowOffsetX + shadowWidth);
            right = Math.max(right, shadowOffsetX + shadowWidth);
            top = Math.max(top, shadowOffsetY + shadowWidth);
            bottom = Math.max(bottom, -shadowOffsetY + shadowWidth);
        }
        if (_enableItalic) {
            //0.0174532925 = 3.141592653 / 180
            let offset = _drawFontSize * Math.tan(12 * 0.0174532925);
            right += offset;
            _contentSizeExtend.width += offset;
        }
        _canvasPadding.x = left;
        _canvasPadding.y = top;
        _canvasPadding.width = left + right;
        _canvasPadding.height = top + bottom;
    }

    _updateProperties (comp, assemblerData) {
        _context = assemblerData.context;
        _canvas = assemblerData.canvas;
        _texture = comp._frame._original ? comp._frame._original._texture : comp._frame._texture;

        _isRetina = (cc.sp.enableLabelRetina && comp.enableRetina === 0) || comp.enableRetina === 1;
        _retinaScale = cc.sp.labelRetinaScale;
        _string = comp.string.toString();
        _fontSize = comp._fontSize;
        _nodeContentSize = comp.node.getContentSize();
        _lineHeight = comp._lineHeight;
        _drawFontSize = _fontSize;
        _underlineThickness = comp.underlineHeight || _drawFontSize / 8;

        if (_isRetina) {
            _fontSize *= _retinaScale;
            _nodeContentSize.width *= _retinaScale;
            _nodeContentSize.height *= _retinaScale;
            _lineHeight *= _retinaScale;
            if (comp.underlineHeight) _underlineThickness *= _retinaScale;
            _drawFontSize = _fontSize;
        }

        _overflow = comp.overflow;
        _canvasSize.width = _nodeContentSize.width;
        _canvasSize.height = _nodeContentSize.height;
        _hAlign = comp.horizontalAlign;
        _vAlign = comp.verticalAlign;
        _color = comp.node.color;
        _enableBold = comp.enableBold;
        _enableItalic = comp.enableItalic;
        _enableUnderline = comp.enableUnderline;
        _fontFamily = getFontFamily(comp);
        _premultiply = comp.srcBlendFactor === cc.macro.BlendFactor.ONE;

        if (CC_NATIVERENDERER) {
            _context._setPremultiply(_premultiply);
        }

        if (_overflow === Overflow.NONE) {
            _isWrapText = false;
        }
        else if (_overflow === Overflow.RESIZE_HEIGHT) {
            _isWrapText = true;
        }
        else {
            _isWrapText = comp.enableWrapText;
        }

        // outline
        _outlineComp = LabelOutline && comp.getComponent(LabelOutline);
        _outlineComp = (_outlineComp && _outlineComp.enabled && _outlineComp.width > 0) ? _outlineComp : null;
        if (_outlineComp) {
            _outlineColor.set(_outlineComp.color);
        }

        // shadow
        _shadowComp = LabelShadow && comp.getComponent(LabelShadow);
        _shadowComp = (_shadowComp && _shadowComp.enabled) ? _shadowComp : null;
        if (_shadowComp) {
            _shadowColor.set(_shadowComp.color);
            // TODO: temporary solution, cascade opacity for outline color
            _shadowColor.a = _shadowColor.a * comp.node.color.a / 255.0;
        }

        this._updatePaddingRect();
    }

    _calculateFillTextStartPosition () {
        let labelX = 0;
        if (_hAlign === macro.TextAlignment.RIGHT) {
            labelX = _canvasSize.width - _canvasPadding.width;
        } else if (_hAlign === macro.TextAlignment.CENTER) {
            labelX = (_canvasSize.width - _canvasPadding.width) / 2;
        }

        let lineHeight = this._getLineHeight();
        let drawStartY = lineHeight * (_splitedStrings.length - 1);
        // TOP
        let firstLinelabelY = _fontSize * (1 - textUtils.BASELINE_RATIO / 2);
        if (_vAlign !== macro.VerticalTextAlignment.TOP) {
            // free space in vertical direction
            let blank = drawStartY + _canvasPadding.height + _fontSize - _canvasSize.height;
            if (_vAlign === macro.VerticalTextAlignment.BOTTOM) {
                // Unlike BMFont, needs to reserve space below.
                blank += textUtils.BASELINE_RATIO / 2 * _fontSize;
                // BOTTOM
                firstLinelabelY -= blank;
            } else {
                // CENTER
                firstLinelabelY -= blank / 2;
            }
        }

        firstLinelabelY += textUtils.BASELINE_OFFSET * _fontSize;

        return cc.v2(labelX + _canvasPadding.x, firstLinelabelY + _canvasPadding.y);
    }

    _setupOutline () {
        _context.strokeStyle = `rgba(${_outlineColor.r}, ${_outlineColor.g}, ${_outlineColor.b}, ${_outlineColor.a / 255})`;
        _context.lineWidth = _outlineComp.width * 2 * (_isRetina ? _retinaScale : 1);
    }

    _setupShadow () {
        _context.shadowColor = `rgba(${_shadowColor.r}, ${_shadowColor.g}, ${_shadowColor.b}, ${_shadowColor.a / 255})`;
        _context.shadowBlur = _shadowComp.blur * (_isRetina ? _retinaScale : 1);
        _context.shadowOffsetX = _shadowComp.offset.x * (_isRetina ? _retinaScale : 1);
        _context.shadowOffsetY = -_shadowComp.offset.y * (_isRetina ? _retinaScale : 1);
    }

    _drawTextEffect (startPosition, lineHeight) {
        if (!_shadowComp && !_outlineComp && !_enableUnderline) return;

        let isMultiple = _splitedStrings.length > 1 && _shadowComp;
        let measureText = this._measureText(_context, _fontDesc);
        let drawTextPosX = 0, drawTextPosY = 0;

        // only one set shadow and outline
        if (_shadowComp) {
            this._setupShadow();
        }
        
        if (_outlineComp) {
            this._setupOutline();
        }

        // draw shadow and (outline or text)
        for (let i = 0; i < _splitedStrings.length; ++i) {
            drawTextPosX = startPosition.x;
            drawTextPosY = startPosition.y + i * lineHeight;
            // multiple lines need to be drawn outline and fill text
            if (isMultiple) {
                if (_outlineComp) {
                    _context.strokeText(_splitedStrings[i], drawTextPosX, drawTextPosY);
                }
                _context.fillText(_splitedStrings[i], drawTextPosX, drawTextPosY);
            }

            // draw underline
            if (_enableUnderline) {
                _drawUnderlineWidth = measureText(_splitedStrings[i]);
                if (_hAlign === macro.TextAlignment.RIGHT) {
                    _drawUnderlinePos.x = startPosition.x - _drawUnderlineWidth;
                } else if (_hAlign === macro.TextAlignment.CENTER) {
                    _drawUnderlinePos.x = startPosition.x - (_drawUnderlineWidth / 2);
                } else {
                    _drawUnderlinePos.x = startPosition.x;
                }
                _drawUnderlinePos.y = drawTextPosY + _drawFontSize / 8;
                _context.fillRect(_drawUnderlinePos.x, _drawUnderlinePos.y, _drawUnderlineWidth, _underlineThickness);
            }
        }

        if (isMultiple) {
            _context.shadowColor = 'transparent';
        }
    }

    _updateTexture () {
        _context.clearRect(0, 0, _canvas.width, _canvas.height);
        // use round for line join to avoid sharp intersect point
        _context.lineJoin = 'round';
        //Add a white background to avoid black edges.
        if (!_premultiply) {
            //TODO: it is best to add alphaTest to filter out the background color.
            let _fillColor = _outlineComp ? _outlineColor : _color;
            _context.fillStyle = `rgba(${_fillColor.r}, ${_fillColor.g}, ${_fillColor.b}, ${_invisibleAlpha})`;
            _context.fillRect(0, 0, _canvas.width, _canvas.height);
            _context.fillStyle = `rgba(${_color.r}, ${_color.g}, ${_color.b}, 1)`;
        } else {
            _context.fillStyle = `rgba(${_color.r}, ${_color.g}, ${_color.b}, ${_color.a / 255.0})`;
        }

        let startPosition = this._calculateFillTextStartPosition();
        let lineHeight = this._getLineHeight();
        let drawTextPosX = startPosition.x, drawTextPosY = 0;
        // draw shadow and underline
        this._drawTextEffect(startPosition, lineHeight);
        // draw text and outline
        for (let i = 0; i < _splitedStrings.length; ++i) {
            drawTextPosY = startPosition.y + i * lineHeight;
            if (_outlineComp) {
                _context.strokeText(_splitedStrings[i], drawTextPosX, drawTextPosY);
            }
            _context.fillText(_splitedStrings[i], drawTextPosX, drawTextPosY);
        }

        if (_shadowComp) {
            _context.shadowColor = 'transparent';
        }

        _texture.handleLoadedTexture();
    }

    _calDynamicAtlas (comp) {
        if(comp.cacheMode !== Label.CacheMode.BITMAP) return;
        let frame = comp._frame;
        // Delete cache in atlas.
        deleteFromDynamicAtlas(comp, frame);
        if (!frame._original) {
            frame.setRect(cc.rect(0, 0, _canvas.width, _canvas.height));
        }
        this.packToDynamicAtlas(comp, frame);
    }

    _clampCanvasSize () {
        let maxTextureSize = cc.renderer.device.caps ? cc.renderer.device.caps.maxTextureSize : MAX_SIZE;
        if (_canvasSize.width > maxTextureSize || _canvasSize.height > maxTextureSize) {
            cc.warn("The maximum texture size supported by the device is " + maxTextureSize);
        }
        _canvasSize.width = Math.min(_canvasSize.width, maxTextureSize);
        _canvasSize.height = Math.min(_canvasSize.height, maxTextureSize);
    }

    _updateLabelDimensions () {
        this._clampCanvasSize();

        let recreate = false;
        if (_canvas.width !== _canvasSize.width) {
            _canvas.width = _canvasSize.width;
            recreate = true
        }

        if (_canvas.height !== _canvasSize.height) {
            _canvas.height = _canvasSize.height;
            recreate = true
        }

        recreate && (_context.font = _fontDesc);
        // align
        _context.textAlign = Alignment[_hAlign];
    }

    _getFontDesc () {
        let fontDesc = _fontSize.toString() + 'px ';
        fontDesc = fontDesc + _fontFamily;
        if (_enableBold) {
            fontDesc = "bold " + fontDesc;
        }
        if (_enableItalic) {
            fontDesc = "italic " + fontDesc;
        }
        return fontDesc;
    }

    _getLineHeight () {
        let nodeSpacingY = _lineHeight;
        if (nodeSpacingY === 0) {
            nodeSpacingY = _fontSize;
        } else {
            nodeSpacingY = nodeSpacingY * _fontSize / _drawFontSize;
        }

        return nodeSpacingY | 0;
    }

    _calculateParagraphLength (paragraphedStrings, ctx) {
        let paragraphLength = [];

        for (let i = 0; i < paragraphedStrings.length; ++i) {
            let width = textUtils.safeMeasureText(ctx, paragraphedStrings[i], _fontDesc);
            paragraphLength.push(width);
        }

        return paragraphLength;
    }

    _measureText (ctx, fontDesc) {
        return function (string) {
            return textUtils.safeMeasureText(ctx, string, fontDesc);
        };
    }

    _calculateShrinkFont (paragraphedStrings) {
        let paragraphLength = this._calculateParagraphLength(paragraphedStrings, _context);
        
        let i = 0;
        let totalHeight = 0;
        let maxLength = 0;

        if (_isWrapText) {
            let canvasWidthNoMargin = _nodeContentSize.width;
            let canvasHeightNoMargin = _nodeContentSize.height;
            if (canvasWidthNoMargin < 0 || canvasHeightNoMargin < 0) {
                return;
            }
            totalHeight = canvasHeightNoMargin + 1;
            let actualFontSize = _fontSize + 1;
            let textFragment = "";
            //let startShrinkFontSize = actualFontSize | 0;
            let left = 0, right = actualFontSize | 0, mid = 0;

            while (left < right) {
                mid = (left + right + 1) >> 1;

                if (mid <= 0) {
                    cc.logID(4003);
                    break;
                }

                _fontSize = mid;
                _fontDesc = this._getFontDesc();
                _context.font = _fontDesc;
                let lineHeight = this._getLineHeight();

                totalHeight = 0;
                for (i = 0; i < paragraphedStrings.length; ++i) {
                    let allWidth = textUtils.safeMeasureText(_context, paragraphedStrings[i], _fontDesc);
                    textFragment = textUtils.fragmentText(paragraphedStrings[i],
                                                        allWidth,
                                                        canvasWidthNoMargin,
                                                        this._measureText(_context, _fontDesc));
                    totalHeight += textFragment.length * lineHeight;
                }

                if (totalHeight > canvasHeightNoMargin) {
                    right = mid - 1;
                } else {
                    left = mid;
                }
            }

            if (left === 0) {
                cc.logID(4003);
            } else {
                _fontSize = left;
                _fontDesc = this._getFontDesc();
                _context.font = _fontDesc;
            }
        } else {
            totalHeight = paragraphedStrings.length * this._getLineHeight();

            for (i = 0; i < paragraphedStrings.length; ++i) {
                if (maxLength < paragraphLength[i]) {
                    maxLength = paragraphLength[i];
                }
            }
            let scaleX = (_canvasSize.width - _canvasPadding.width) / maxLength;
            let scaleY = _canvasSize.height / totalHeight;

            _fontSize = (_drawFontSize * Math.min(1, scaleX, scaleY)) | 0;
            _fontDesc = this._getFontDesc();
            _context.font = _fontDesc;
        }
    }

    _calculateWrapText (paragraphedStrings) {
        if (!_isWrapText) return;

        _splitedStrings = [];
        let canvasWidthNoMargin = _nodeContentSize.width;
        for (let i = 0; i < paragraphedStrings.length; ++i) {
            let allWidth = textUtils.safeMeasureText(_context, paragraphedStrings[i], _fontDesc);
            let textFragment = textUtils.fragmentText(paragraphedStrings[i],
                                                    allWidth,
                                                    canvasWidthNoMargin,
                                                    this._measureText(_context, _fontDesc));
            _splitedStrings = _splitedStrings.concat(textFragment);
        }
    }

    _calculateLabelFont () {
        let paragraphedStrings = _string.split('\n');

        _splitedStrings = paragraphedStrings;
        _fontDesc = this._getFontDesc();
        _context.font = _fontDesc;

        switch (_overflow) {
            case Overflow.NONE: {
                let canvasSizeX = 0;
                let canvasSizeY = 0;
                for (let i = 0; i < paragraphedStrings.length; ++i) {
                    let paraLength = textUtils.safeMeasureText(_context, paragraphedStrings[i], _fontDesc);
                    canvasSizeX = canvasSizeX > paraLength ? canvasSizeX : paraLength;
                }
                canvasSizeY = (_splitedStrings.length + textUtils.BASELINE_RATIO) * this._getLineHeight();
                let rawWidth = parseFloat(canvasSizeX.toFixed(2));
                let rawHeight = parseFloat(canvasSizeY.toFixed(2));
                _canvasSize.width = rawWidth + _canvasPadding.width;
                _canvasSize.height = rawHeight + _canvasPadding.height;
                _nodeContentSize.width = rawWidth + _contentSizeExtend.width;
                _nodeContentSize.height = rawHeight + _contentSizeExtend.height;
                break;
            }
            case Overflow.SHRINK: {
                this._calculateShrinkFont(paragraphedStrings);
                this._calculateWrapText(paragraphedStrings);
                break;
            }
            case Overflow.CLAMP: {
                this._calculateWrapText(paragraphedStrings);
                break;
            }
            case Overflow.RESIZE_HEIGHT: {
                this._calculateWrapText(paragraphedStrings);
                let rawHeight = (_splitedStrings.length + textUtils.BASELINE_RATIO) * this._getLineHeight();
                _canvasSize.height = rawHeight + _canvasPadding.height;
                // set node height
                _nodeContentSize.height = rawHeight + _contentSizeExtend.height;
                break;
            }
        }
    }
}

