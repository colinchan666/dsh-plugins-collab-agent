# Registry API Contract (spike)

Base: `http://127.0.0.1:8787`（或 `PORT`）。所有响应 `application/json`。

## 认证

| 头 | 用途 |
|---|---|
| `x-registry-token` | 可选；注册中心级 token（`REGISTRY_TOKEN`） |
| `Authorization: Bearer <sessionToken>` | 会话级 token（heartbeat / delete / task） |

## 错误信封

```json
{ "error": { "code": "SESSION_CONFLICT", "message": "..." } }
```

## 端点

| 方法 | 路径 | 成功 | 主要错误 |
|---|---|---|---|
| GET | `/health` | `200 { ok: true }` | — |
| POST | `/v1/sessions` | `201 { sessionId, sessionToken, epoch, retryAfter }` + `Retry-After` | `400 INVALID_CARD` / `400 INVALID_JSON` / `403 NAMESPACE_UNVERIFIED` / `409 SESSION_CONFLICT` / `422 CARD_UNREACHABLE` |
| POST | `/v1/sessions/{id}/heartbeat` | `202 { sessionId, lastHeartbeat, retryAfter }` + `Retry-After` | `401 INVALID_SESSION_TOKEN` / `404 SESSION_NOT_FOUND` / `410 SESSION_EXPIRED` |
| DELETE | `/v1/sessions/{id}` | `200 { ok: true }` | `401 INVALID_SESSION_TOKEN` / `404 SESSION_NOT_FOUND` |
| GET | `/v1/sessions?skill=&label=` | `200 { sessions: Session[] }` | — |
| GET | `/.well-known/agents` | `200 { agents: AgentCard[] }` | — |
| POST | `/v1/sessions/{id}/tasks` | `202 { taskId, queued }` | — |
| GET | `/v1/sessions/{id}/tasks/next` | `200 { task }` / `204` + `Retry-After` | `401 INVALID_SESSION_TOKEN` |
| POST | `/v1/tasks/{taskId}/result` | `200 { ok: true }` | `401 INVALID_SESSION_TOKEN` / `404 TASK_NOT_FOUND` |
| GET | `/v1/tasks/{taskId}` | `200 { taskId, result }` | `404 TASK_NOT_FOUND` |
| WS | `/v1/stream` | `101` | 非法 token 关闭连接 |

离线（无 WS）时任务进入队列，`GET .../tasks/next` 轮询领取；WS 连接后队列自动 flush。

## Session

```json
{
  "sessionId": "string",
  "namespace": "string",
  "card": { "name": "string", "skills": [] },
  "leaseSeconds": 60,
  "epoch": 1,
  "lastHeartbeat": 1796000000000
}
```

## 反向通道

```text
client → server  {"type":"hello","sessionId":"...","token":"..."}
server → client  {"type":"welcome","sessionId":"..."}
server → client  {"type":"task.assign","task":{"taskId":"...","kind":"echo"}}
client → server  {"type":"task.result","taskId":"...","ok":true}
```

## 备注

- 会话 token 只在注册响应返回一次；
- `replace: true` 可重新注册同一 sessionId，旧 token 失效（epoch +1）；
- `DB_FILE` 设置后会话持久化到 SQLite。
