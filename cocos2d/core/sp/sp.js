/****************************************************************************
 Copyright (c) 2022 SmallMain
 Copyright (c) 2017-2018 Xiamen Yaji Software Co., Ltd.

 High-DPI label settings ported from Cocos Enhance Kit.
 ****************************************************************************/

/**
 * High-DPI text rendering settings.
 * Defaults match Cocos Enhance Kit: the feature is allowed globally,
 * but the raster scale stays 1 so existing visuals do not change.
 */
cc.sp = {
    /**
     * Whether Label/RichText use high-DPI rasterization by default.
     * Per-component `enableRetina` can override this.
     */
    enableLabelRetina: true,

    /**
     * Internal text texture scale. 1 keeps the original 1x rasterization.
     * Set to 2 for Retina-like sharpness. Values above 2 cost more memory
     * without a matching clarity gain on typical displays.
     */
    labelRetinaScale: 1,
};
