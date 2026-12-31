在工作区独立子目录创建插件，先 plugin_get_schema({}) 获取实际清单契约。第一步写入示例 `write_file({path:"my-panel/index.html", content:"<p>Hello</p>", create_dirs: true})`，自动创建缺失父目录。勿修改宿主、读取密钥、加载 CDN 或执行安装脚本。
plugin.json 使用 schemaVersion:2、id、name、三段 version、permissions、contributions 和可选 settingsSchema。界面用 web:"index.html" 或 panel:{title,text}，挂件加 widget:true。文件用相对路径，bundle 为 {manifest,files}，二进制值用 {base64}。最小权限。
有 UI 时按需 plugin_get_schema({topic:"ui-design"})，推荐查询 ui-kit 并自愿采用 contributions.uiKit={name:"moduhelm",version:1}。自定义外观注意 html/body 边距、[hidden]、360px 窄栏、深浅主题及减动效。查询 slots 注册入口，不能自行接管宿主按钮。
查询 bridge 和 host-env 了解通信。通过 parent.postMessage({id,method,params},'*') 调用 Bridge，校验消息来自 parent。mh.context 只含本插件身份与运行形态。mh:host-env 是宿主推送，缺失字段须兼容。实时统计按需 mh.statistics.get。实例偏好用 mh.settings.get/set，收到 mh:settings-changed 重新读取。
plugin_validate({directory}) 后逐项修复。plugin_install_preview 交给用户确认，full 可直接 plugin_install。仅开发时加 develop:true。plugin_get_logs 与 plugin_get_errors 诊断，plugin_dev_reload 强制刷新。明确区分已测试与未测试行为。
