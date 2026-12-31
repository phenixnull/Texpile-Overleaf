# 在同步的 Overleaf 项目中选择编译位置

从桌面端的 Overleaf 列表打开项目，等镜像同步完成。点击工具栏编译按钮右侧的箭头，选择「云端编译」或「本地编译」。切换只改变下一次编译的位置。点击主按钮或按 `Ctrl+Alt+Enter` 开始编译。直接打开普通本地文件夹时，仍使用原来的编译菜单。

| 选项     | 编译方式                                           | 适用场景                                     |
| -------- | -------------------------------------------------- | -------------------------------------------- |
| 云端编译 | 使用 Overleaf 项目的编译设置，新项目默认选择这一项 | 复现协作者使用的编译环境                     |
| 本地编译 | 使用本机 `latexmk` 和 TeX Live，初次默认 pdfLaTeX  | 需要本机字体、宏包或在本机执行较长的编译任务 |

在「编译设置」中选择 pdfLaTeX、XeLaTeX 或 LuaLaTeX。点击「保存」只记录选择，点击「保存并运行」会立即编译。本机按服务器和项目记住偏好，协作者的设置保持原样。正在编译时，先停止或等本次结束再切换。切换位置或本地引擎后，重新编译即可刷新预览和诊断。

![编译设置中的本地引擎选择](compile-settings.png)

**两种模式下，在线编辑仍会同步到 Overleaf。** 本地 PDF、日志和辅助文件写入镜像内的 `.texpile/local-build/<引擎名>/`，该目录不参与同步。临时镜像可能在退出时清理。需要保留 PDF 时，请从「在文件夹中显示输出」进入输出目录，将文件另存到镜像外。

本地命令带有 `-norc` 和 `-no-shell-escape`，忽略 latexmk 配置文件并关闭 shell escape。仅在信任项目内容时执行本地编译。缺少字体、宏包或依赖特殊构建步骤时，请查看日志。编译失败后可手动切换，程序不会自动改用另一端。

## 从源码构建

在仓库根目录使用 Node.js 24 和 `pnpm@10.14.0`。首次安装需要下载依赖。若要运行本地编译，请安装含 `latexmk`、BibTeX 和相应引擎的 TeX Live，并保证应用能找到它们。

```sh
pnpm install --frozen-lockfile
pnpm app:build
```

`pnpm app:build` 构建 MathLive、编辑器和 Electron 主进程。按需执行以下命令。

| 命令                                     | 用途                                                |
| ---------------------------------------- | --------------------------------------------------- |
| `pnpm electron:dev`                      | 启动开发版桌面应用                                  |
| `pnpm dist:portable`                     | 在 Windows 构建便携 ZIP                             |
| `pnpm dist`                              | 构建当前平台的软件包                                |
| `pnpm --filter texpile-editor run build` | 只重新构建编辑器，输出在 `apps/texpile-editor/dist` |

仓库保留[原版源码](https://github.com/texpile/texpile/tree/3f2abf38b6c8945b90a4e5ece2a30823c241458c)、许可证和构建资源。源码中没有打包个人账号、浏览器会话、项目镜像或本机 TeX Live。新环境需要自行登录。对外分发前请查看 [LICENSE](../../LICENSE) 和 [TRADEMARK.md](../../TRADEMARK.md)。

## 验证编译与同步

安装依赖后，在仓库根目录运行以下测试。同步测试使用两个模拟客户端和一个内存服务器。界面测试在独立的无头 Chrome 中运行，用本地组件模拟一次云端编译和一次本地编译，不需要登录 Overleaf。

```sh
pnpm --filter texpile-editor exec vitest run tests/unit/lib/workspace/overleafBuild.test.ts tests/unit/views/workspace/CompileOptionsMenu.svelte.test.ts tests/unit/lib/workspace/compile tests/unit/lib/workspace/mainFileMissing.test.ts tests/unit/lib/overleaf/ tests/unit/lib/mirror/
node tools/overleaf-compile/verify-picker.mjs
```

若本机已有 TeX Live 且命令行能找到 `latexmk`，可在 PowerShell 中另行验证三种真实引擎。测试在临时目录生成样例文档，并检查 PDF、参考文献和 SyncTeX。

```powershell
$env:TEXPILE_TEST_TEXLIVE = '1'
pnpm --filter texpile-editor exec vitest run tests/unit/lib/workspace/overleafBuild.test.ts
Remove-Item Env:TEXPILE_TEST_TEXLIVE
```

完成编辑器构建后，可用 Python 3.11+ 和 Chrome 分别检查编译入口及渲染器加载情况。`verify-installed.mjs` 默认读取构建目录，也可传入已安装的 `app-dist` 目录。

```sh
python tools/overleaf-compile/deploy-editor.py --check-build
node tools/overleaf-compile/verify-installed.mjs
```

## 可选操作 · 仅替换 Windows 2.3.0 便携版前端

常规源码构建无需这一步。若要保留现有的 2.3.0 主程序，请先退出应用并备份。安装根目录下需有 `App/Texpile.exe`、`App/resources/app-dist/` 和 `_setup/Texpile-2.3.0-portable.zip` 原版压缩包。先执行上面的构建检查，再将示例路径替换成实际安装根目录。

```powershell
$root = 'C:\Apps\Texpile'
python tools/overleaf-compile/deploy-editor.py --install --root "$root"
node tools/overleaf-compile/verify-installed.mjs "$root\App\resources\app-dist"
```

脚本会比对原版压缩包，在 `_setup/original-2.3.0-<时间戳>/` 备份前端并保存校验清单，随后切换入口。升级过的版本或已改动的资源会导致校验停止。需要再次核验时，用 `python tools/overleaf-compile/deploy-editor.py --verify "<备份目录>"`。需要还原时，退出应用后运行该备份目录中的 `恢复原版.cmd`。还原只切换入口，保留新增资源。安装目录和备份应保存在仓库外。

## 代码入口

- [同步连接和本机偏好](../../apps/texpile-editor/src/lib/mirror/remoteBuild.svelte.ts)保留远端连接，按项目选择编译位置。
- [编译流程](../../apps/texpile-editor/src/lib/workspace/compilePipeline.svelte.ts)处理运行、取消和状态切换。[产物定位](../../apps/texpile-editor/src/lib/workspace/compileProducts.ts)和 [SyncTeX 导航](../../apps/texpile-editor/src/lib/workspace/syncTexNav.ts)跟随所选位置。
- [Overleaf 云端编译](../../apps/texpile-editor/src/lib/overleaf/build/overleafCompile.ts)与[本地命令](../../apps/texpile-editor/src/lib/workspace/compileCommand.ts)分别负责两种执行路径。
- [编译菜单](../../apps/texpile-editor/src/views/workspace/CompileOptionsMenu.svelte)、[编译设置](../../apps/texpile-editor/src/lib/modals/workspace/CompileCommandModal.svelte)和[回归测试](../../apps/texpile-editor/tests/unit/lib/workspace/overleafBuild.test.ts)覆盖用户操作和行为验证。
