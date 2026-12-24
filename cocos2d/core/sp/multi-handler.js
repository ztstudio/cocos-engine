/****************************************************************************
 Copyright (c) 2022 SmallMain

 CHAR / multi-texture material slot manager, ported from Cocos Enhance Kit.
 ****************************************************************************/

function MultiHandler (material) {
    if (material) {
        this.material = material;
    } else {
        this.material = cc.Material.create(cc.sp.multi2dSpriteEffectAsset);
        this.material.name = 'multi-2d-universal';
        this.material.define('USE_TEXTURE', true);
        this.material.define('USE_MULTI_TEXTURE', true);
    }
    this.textures = [];
    this.hasEmptySlot = false;
    this.material._multiHandler = this;
    this.syncTextures();
}

MultiHandler.prototype.syncTextures = function () {
    const effect = this.material.effect;
    const properties = effect.passes[0]._properties;

    for (let i = 0; i < 8; i++) {
        const name = cc.sp.propertyIndex2Name(i);
        this.textures[i] = properties[name] ? properties[name].value : null;
    }

    this.hasEmptySlot = true;
    this.getEmptyIndex();
};

MultiHandler.prototype.setTexture = function (index, texture) {
    this.textures[index] = texture ? texture.getImpl() : null;
    this.material.setProperty(cc.sp.propertyIndex2Name(index), texture);
    if (texture == null) this.hasEmptySlot = true;
};

MultiHandler.prototype.removeTexture = function (texture) {
    const index = this.getIndex(texture);
    if (index !== -1) {
        this.setTexture(index, null);
    }
};

MultiHandler.prototype.hasTexture = function (texture) {
    return this.textures.indexOf(texture) !== -1;
};

MultiHandler.prototype.getIndex = function (texture) {
    return this.textures.indexOf(texture);
};

MultiHandler.prototype.getTexture = function (index) {
    return this.textures[index];
};

MultiHandler.prototype.getEmptyIndex = function () {
    if (!this.hasEmptySlot) return -1;
    const index = this.textures.indexOf(null);
    if (index !== -1) {
        return index;
    }
    this.hasEmptySlot = false;
    return -1;
};

MultiHandler.prototype.autoSetTexture = function (texture) {
    const index = this.getEmptyIndex();
    if (index === -1) {
        return -1;
    }
    this.setTexture(index, texture);
    return index;
};

cc.sp.MultiHandler = MultiHandler;
module.exports = MultiHandler;
