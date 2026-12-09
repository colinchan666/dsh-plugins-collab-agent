# Registry Adapter（spike）

把注册中心 HTTP API 包成 **DSH 工具形状**（`name` / `description` / `parameters` / `execute`），
后续可直接挂到插件的 `ctx.tools.register`。

## 工具

| 工具 | 作用 |
|---|---|
| `collab_registry_publish` | 注册会话（返回 sessionId / epoch / retryAfter） |
| `collab_registry_list` | 按 skill / label 发现 |
| `collab_registry_heartbeat` | 续约（adapter 内存持有 sessionToken） |
| `collab_registry_unregister` | 注销 |
| `collab_registry_task` | 下发结构化任务（需要会话已建反向流） |
| `collab_registry_task_result` | 查询任务结果 |

## 用法

```js
import { createRegistryTools } from './src/tools.mjs'

const tools = createRegistryTools({
  registryUrl: 'https://registry.example.com',
  registryToken: process.env.COLLAB_REGISTRY_TOKEN,
})
for (const tool of tools) ctx.tools.register(tool)
```

## 说明

- 这是适配器原型，不修改现有插件；
- sessionToken 只保存在 adapter 内存，不落盘；
- 生产接入时建议把 token 存入 session 私有目录并加密。
