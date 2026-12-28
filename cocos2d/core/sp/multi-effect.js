/****************************************************************************
 Runtime multi-texture effect for CHAR labels.

 The kit loads this from an editor extension bundle. This engine port builds
 the same 8-slot effect at runtime so CHAR batching does not depend on a
 project-side asset bundle.
 ****************************************************************************/

const VERT = `
precision highp float;
uniform mat4 cc_matViewProj;
uniform mat4 cc_matWorld;
attribute vec3 a_position;
attribute vec4 a_color;
attribute vec2 a_uv0;
attribute float a_texId;
varying vec4 v_color;
varying vec2 v_uv0;
varying float v_texId;
void main () {
  vec4 pos = vec4(a_position, 1.0);
  #if CC_USE_MODEL
  pos = cc_matViewProj * cc_matWorld * pos;
  #else
  pos = cc_matViewProj * pos;
  #endif
  v_uv0 = a_uv0;
  v_texId = a_texId;
  v_color = a_color;
  gl_Position = pos;
}
`;

const FRAG = `
precision highp float;
uniform sampler2D texture;
uniform sampler2D texture2;
uniform sampler2D texture3;
uniform sampler2D texture4;
uniform sampler2D texture5;
uniform sampler2D texture6;
uniform sampler2D texture7;
uniform sampler2D texture8;
uniform float alphaThreshold;
varying vec4 v_color;
varying vec2 v_uv0;
varying float v_texId;
void main () {
  vec4 o = vec4(1.0, 1.0, 1.0, 1.0);
  if (v_texId < 0.5) {
    o = texture2D(texture, v_uv0);
  } else if (v_texId < 1.5) {
    o = texture2D(texture2, v_uv0);
  } else if (v_texId < 2.5) {
    o = texture2D(texture3, v_uv0);
  } else if (v_texId < 3.5) {
    o = texture2D(texture4, v_uv0);
  } else if (v_texId < 4.5) {
    o = texture2D(texture5, v_uv0);
  } else if (v_texId < 5.5) {
    o = texture2D(texture6, v_uv0);
  } else if (v_texId < 6.5) {
    o = texture2D(texture7, v_uv0);
  } else {
    o = texture2D(texture8, v_uv0);
  }
  o *= v_color;
  #if USE_ALPHA_TEST
  if (o.a < alphaThreshold) discard;
  #endif
  gl_FragColor = o;
}
`;

const enums = require('../../renderer/enums');

function samplerProp () {
    return { type: enums.PARAM_TEXTURE_2D, value: null };
}

function createMulti2dEffectAsset () {
    if (!cc.renderer || !cc.renderer._forward || !cc.renderer._forward._programLib) {
        return null;
    }

    const programName = 'sp-multi-2d-universal';
    const lib = cc.renderer._forward._programLib;
    // Native ProgramLib has define/getTemplate (jsb-adapter) but not hasProgram.
    const exists = (typeof lib.hasProgram === 'function' && lib.hasProgram(programName))
        || (typeof lib.getTemplate === 'function' && lib.getTemplate(programName));
    if (!exists) {
        lib.define({
            name: programName,
            vert: VERT,
            frag: FRAG,
            defines: [
                { name: 'USE_TEXTURE', type: 'boolean' },
                { name: 'USE_MULTI_TEXTURE', type: 'boolean' },
                { name: 'USE_ALPHA_TEST', type: 'boolean' },
                { name: 'CC_USE_MODEL', type: 'boolean' },
            ],
            attributes: [
                { name: 'a_position', type: 'vec3' },
                { name: 'a_color', type: 'vec4' },
                { name: 'a_uv0', type: 'vec2' },
                { name: 'a_texId', type: 'float' },
            ],
            uniforms: [
                { name: 'texture', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture2', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture3', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture4', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture5', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture6', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture7', type: enums.PARAM_TEXTURE_2D },
                { name: 'texture8', type: enums.PARAM_TEXTURE_2D },
                { name: 'alphaThreshold', type: 'float' },
            ],
        });
    }

    const asset = new cc.EffectAsset();
    asset.name = 'multi-2d-universal';
    asset.shaders = [];
    asset.properties = {};
    asset.techniques = [{
        name: 0,
        passes: [{
            program: programName,
            blendState: {
                targets: [{
                    blend: true,
                }],
            },
            rasterizerState: {
                cullMode: cc.gfx.CULL_NONE,
            },
            properties: {
                texture: samplerProp(),
                texture2: samplerProp(),
                texture3: samplerProp(),
                texture4: samplerProp(),
                texture5: samplerProp(),
                texture6: samplerProp(),
                texture7: samplerProp(),
                texture8: samplerProp(),
                alphaThreshold: { type: enums.PARAM_FLOAT, value: 0.5 },
            },
        }],
    }];
    asset.onLoad();
    return asset;
}

function ensureCharMultiReady () {
    if (cc.sp.inited && cc.sp.multi2dSpriteEffectAsset) {
        return true;
    }
    if (cc.game.renderType === cc.game.RENDER_TYPE_CANVAS) {
        return false;
    }
    let effect = null;
    try {
        effect = createMulti2dEffectAsset();
    } catch (err) {
        cc.warn('CHAR multi-texture effect is unavailable:', err);
        return false;
    }
    if (!effect) {
        return false;
    }
    cc.sp.MAX_MULTITEXTURE_NUM = 8;
    cc.sp.multi2dSpriteEffectAsset = effect;
    effect.addRef && effect.addRef();
    if (cc.sp.multiBatcher && cc.sp.multiBatcher.handlers.length === 0) {
        cc.sp.multiBatcher.init();
    }
    cc.sp.inited = true;
    return true;
}

module.exports = {
    createMulti2dEffectAsset,
    ensureCharMultiReady,
};
