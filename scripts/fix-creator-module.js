/**
 * Creator 2.4 编译自定义引擎时，会把部分依赖按 CommonJS 直接执行。
 * baseline-browser-mapping 的 dist/index.js 是 ES Module，构建会报 Unexpected token 'export'。
 * 安装后把它换成同目录的 CommonJS 版本，并去掉 type:module，避免再次踩中。
 */
const fs = require("fs");
const path = require("path");

const pkgDir = path.join(__dirname, "..", "node_modules", "baseline-browser-mapping");
const pkgFile = path.join(pkgDir, "package.json");
const cjsFile = path.join(pkgDir, "dist", "index.cjs");
const jsFile = path.join(pkgDir, "dist", "index.js");

if (!fs.existsSync(pkgFile) || !fs.existsSync(cjsFile) || !fs.existsSync(jsFile)) {
	process.exit(0);
}

const source = fs.readFileSync(jsFile, "utf8");
if (/\bexport\s*\{/.test(source) || source.includes("export {")) {
	fs.copyFileSync(cjsFile, jsFile);
}

const pkg = JSON.parse(fs.readFileSync(pkgFile, "utf8"));
if (pkg.type === "module") {
	delete pkg.type;
	fs.writeFileSync(pkgFile, JSON.stringify(pkg, null, 2) + "\n");
}
