/****************************************************************************
 Copyright (c) 2022 SmallMain

 Shared multi-texture material pool, ported from Cocos Enhance Kit.
 ****************************************************************************/

const MultiHandler = require('./multi-handler');

function MultiBatcher () {
    this.handlers = [];
    this.nextHandler = null;
}

MultiBatcher.prototype.init = function () {
    const handler = new MultiHandler();
    this.handlers.push(handler);
    this.nextHandler = handler;
};

MultiBatcher.prototype.requsetMaterial = function (texture) {
    if (!texture._multiMaterial) {
        let handler = this.nextHandler;
        let index = handler.getEmptyIndex();
        if (index === -1) {
            for (let i = 0; i < this.handlers.length; i++) {
                const _handler = this.handlers[i];
                index = _handler.getEmptyIndex();
                if (index !== -1) {
                    handler = _handler;
                    this.nextHandler = handler;
                    break;
                }
            }

            if (index === -1) {
                handler = new MultiHandler();
                this.handlers.push(handler);
                this.nextHandler = handler;
                index = 0;
            }
        }

        texture.linkMaterial(handler.material, index);
    }
    return texture._multiMaterial;
};

MultiBatcher.prototype.reset = function () {
    this.handlers.length = 0;
    this.nextHandler = null;
};

cc.sp.multiBatcher = new MultiBatcher();
cc.sp.MultiBatcher = MultiBatcher;
module.exports = MultiBatcher;
