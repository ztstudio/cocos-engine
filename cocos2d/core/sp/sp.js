/****************************************************************************
 Copyright (c) 2022 SmallMain
 Copyright (c) 2017-2018 Xiamen Yaji Software Co., Ltd.

 High-DPI label settings and CHAR multi-texture helpers ported from
 Cocos Enhance Kit. Dynamic atlas is intentionally left unchanged.
 ****************************************************************************/

cc.sp = {
    inited: false,

    /**
     * Maximum multi-texture slots. CHAR atlases use the same limit.
     */
    MAX_MULTITEXTURE_NUM: 8,

    /**
     * Whether Label/RichText use high-DPI rasterization by default.
     * Per-component `enableRetina` can override this.
     */
    enableLabelRetina: true,

    /**
     * Internal text texture scale. 1 keeps the original 1x rasterization.
     */
    labelRetinaScale: 1,

    /**
     * How many CHAR atlases are linked into the shared multi-batcher.
     * CHAR labels themselves always use the dedicated CHAR multi-material.
     */
    charAtlasAutoBatchCount: 8,

    /**
     * Whether CHAR atlases reset when a new scene launches.
     */
    charAtlasAutoResetBeforeSceneLoad: true,

    /**
     * Built-in multi-texture effect used by CHAR labels.
     */
    multi2dSpriteEffectAsset: null,

    i2nMap: ['texture'],
    n2iMap: { texture: 0 },

    propertyIndex2Name (index) {
        return this.i2nMap[index];
    },

    propertyName2Index (name) {
        return this.n2iMap[name];
    },
};

for (let i = 1; i < 8; i++) {
    const name = 'texture' + (i + 1);
    cc.sp.i2nMap[i] = name;
    cc.sp.n2iMap[name] = i;
}
