# 任务管理 · DeepSeek Harness

在 DeepSeek Harness Desktop 里记备忘、排任务、看日历。数据保存在本机，所有工作区共用一份清单。

## 安装

1. 打开 **插件 → 添加插件 → 安装第三方插件**。
2. 将下方的 GitHub 链接粘贴到「包名或地址」，点击 **安装**。

   ```text
   https://github.com/2710165659/dsh-plugin-task
   ```

3. 启用「任务管理」，然后从 **更多 → 任务管理** 打开。

## 项目特点

- **周清单**　回车添加，勾选完成。拖动卡片改期，拉动边缘按半天调整时长，支持隐藏已完成任务。
- **备忘与日历**　没定日期的事先记到备忘，拖到迷你周历就变成待办。月历可查看和编辑跨天任务。
- **会话快捷清单**　点击会话右上角的清单图标，边聊边在右侧管理任务。
- **AI 助手**　直接说「列出本周待办」或「把评审改到周五」。在设置中开启「全局 MCP」后，普通会话也能管理任务。

![周清单中的半天任务、跨天排期和完成状态](docs/images/week.png)

<details>
<summary>查看备忘和日历截图</summary>

![备忘页的快速输入框和便签](docs/images/memo.png)

![月历中的跨天任务与状态筛选](docs/images/calendar.png)

</details>

## 开发

基于 DSH `0.4.0-rc.2`，使用 Node.js 24 运行 `node --test test/plugin.test.js`。
