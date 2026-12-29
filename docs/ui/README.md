# ModuHelm UI · v0.4.4

双击 [index.html](index.html) 即可离线查看 14 组、43 个交互示例。用 Ctrl + K 搜索名称或组件 ID，右上角切换主题、字体与动效。每个示例附规格、交互、开发说明或分级操作指引。“查看代码”提供初始 HTML 和整页 CSS、交互参考。

- [基础设计标准](BASIC.md)适合保留独立品牌的插件。
- [推荐设计标准](RECOMMENDED.md)给出内置桌面采用的排版、布局和动效。
- [会话权限](index.html#Permission)、[配音波形](index.html#AudioResult)、[上下文](index.html#ContextPanel)、[执行轨迹](index.html#Trace)和[双窗格交互](index.html#levels)可直接定位。

## 复用

独立页面引入 `moduhelm.css`，给容器添加 `mh` 类和主题名。下面的示例不需要宿主或展示脚本。

```html
<link rel="stylesheet" href="moduhelm.css">
<div class="mh" data-theme="深灰">
  <div class="row">
    <button type="button" class="btn primary">保存视图</button>
    <button type="button" class="btn flat">取消</button>
  </div>
</div>
```

六套色板和通用控件位于基础样式表。业务样式见 `components.css`，交互示例见 `components.js`、`patterns.js` 和 `interaction.js`，依赖展示中心页面结构。功能由接入方绑定真实接口。示例不连接核心，不操作文件，不发送消息，音频演示仅模拟时间变化。

## 维护

在本目录运行 `node build.cjs`，使用随附 `assets.json` 离线重建单文件 HTML。更改图标时先在完整项目安装已锁定的前端依赖，再运行 `node build.cjs --refresh`。源代码及基础样式按随附 [LICENSE](LICENSE) 分发，Lucide 的版权与许可在资源文件及页面“关于与许可”中。本目录不含字体文件。

运行 `node test.cjs` 和 `node test-levels.cjs` 需要 Playwright、Chromium 及本机 Noto Sans SC、Cascadia Mono。测试在当前目录生成截图。测试覆盖窄窗、组件交互、字体实际命中、六主题及局部确认时跨窗格编辑。
