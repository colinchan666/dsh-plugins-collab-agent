# 阿里云 ECS 部署 Remote 协同（原生 Node）

本文把 `feat/remote-collab` 打包为原生 Node 运行时，部署到阿里云 ECS。
不使用 Docker、Kubernetes 或 Helm。

## 1. 规划

示例：

```text
ECS:        Ubuntu 24.04 LTS, 2 vCPU / 4 GB
Registry:   registry.example.com  -> 127.0.0.1:8787
Data:       data.example.com      -> 127.0.0.1:8790
数据根:     /srv/dsh-collab/shared
代码:       /opt/dsh-collab
配置:       /etc/dsh-collab
```

安全组只开放：

```text
22/tcp   SSH
80/tcp   HTTP（Caddy 申请证书）
443/tcp  HTTPS
```

不要开放 8787/8790 到公网。

## 2. 本地打包

```bash
cd /path/to/dsh-collab-agent
git checkout feat/remote-collab
scripts/package-remote-stack.sh /tmp/dsh-collab-remote.tar.gz
scp /tmp/dsh-collab-remote.tar.gz root@<ECS_IP>:/tmp/
```

包内包含：

```text
dsh-collab/                插件源码（gateway 会引用其 data-store）
dsh-collab/spike/registry  Registry
dsh-collab/spike/data-gateway
dsh-collab/spike/registry/schema.sql
dsh-collab/docs/deploy-aliyun-ecs.md
```

也可以在 ECS 上 `git clone` 对应分支；生产建议使用打包产物，避免把开发目录带上去。

## 3. 安装系统依赖

```bash
sudo apt update
sudo apt install -y postgresql redis-server caddy curl ca-certificates

# Node.js 24（NodeSource）
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node --version   # v24.x
```

确认：

```bash
psql --version
redis-server --version
caddy version
```

## 4. 创建运行账户和目录

```bash
sudo useradd --system --home /opt/dsh-collab --shell /usr/sbin/nologin dsh-collab || true
sudo mkdir -p /opt/dsh-collab /etc/dsh-collab /srv/dsh-collab/shared/data
sudo tar -xzf /tmp/dsh-collab-remote.tar.gz -C /opt
sudo chown -R dsh-collab:dsh-collab /opt/dsh-collab /srv/dsh-collab
sudo chmod 750 /opt/dsh-collab /srv/dsh-collab
```

目录结构：

```text
/opt/dsh-collab/
  spike/registry
  spike/data-gateway
  dsh-collab/lib
```

## 5. PostgreSQL

```bash
sudo -u postgres psql <<'SQL'
CREATE ROLE collab LOGIN PASSWORD '替换成强密码';
CREATE DATABASE collab OWNER collab;
SQL

psql 'postgres://collab:替换成强密码@127.0.0.1:5432/collab' \
  -f /opt/dsh-collab/spike/registry/schema.sql
```

升级时重复执行 `schema.sql`，脚本是幂等的。

## 6. Redis

```bash
sudo systemctl enable --now redis-server
redis-cli ping
```

如启用密码，在 `/etc/redis/redis.conf` 设置 `requirepass`，并在 registry 的
`REDIS_URL` 中使用同一密码。

## 7. 生成 token

```bash
REGISTRY_TOKEN=$(openssl rand -hex 32)
NAMESPACE_TOKEN=$(openssl rand -hex 32)
printf 'REGISTRY_TOKEN=%s\nNAMESPACE_TOKEN=%s\n' "$REGISTRY_TOKEN" "$NAMESPACE_TOKEN"
```

保存好：

- `REGISTRY_TOKEN`：管理 API / gateway 调用 registry 使用；
- `NAMESPACE_TOKEN`：插件注册和 dataset 访问使用；
- 两者不要写进 git。

## 8. Registry 配置

```bash
sudo tee /etc/dsh-collab/registry.env >/dev/null <<EOF
PORT=8787
DATABASE_URL=postgres://collab:替换成强密码@127.0.0.1:5432/collab
REDIS_URL=redis://127.0.0.1:6379
NAMESPACE_TOKENS=org-quant=${NAMESPACE_TOKEN}
REGISTRY_TOKEN=${REGISTRY_TOKEN}
TASK_TTL_MS=86400000
AUDIT_TTL_MS=2592000000
RESULT_RETRY_MS=10000
MAX_RESULT_NOTIFICATIONS=5
EOF
sudo chmod 600 /etc/dsh-collab/registry.env
sudo chown root:root /etc/dsh-collab/registry.env
```

安装 registry 依赖：

```bash
cd /opt/dsh-collab/spike/registry
sudo -u dsh-collab npm install --omit=dev
```

## 9. Data Gateway 配置

Gateway 读取 registry 写出的共享数据目录，并向 registry 查询 dataset ACL。

```bash
sudo tee /etc/dsh-collab/gateway.env >/dev/null <<EOF
PORT=8790
COLLAB_SHARED_ROOT=/srv/dsh-collab/shared
DATA_GATEWAY_NAMESPACE_TOKENS=org-quant=${NAMESPACE_TOKEN}
REGISTRY_URL=http://127.0.0.1:8787
REGISTRY_TOKEN=${REGISTRY_TOKEN}
EOF
sudo chmod 600 /etc/dsh-collab/gateway.env
```

注意：

- `COLLAB_SHARED_ROOT` 必须包含 `data/`；
- 启用 `DATA_GATEWAY_NAMESPACE_TOKENS` 后，插件必须发送匹配的 namespace 和 token；
- Gateway 只读共享目录。

## 10. systemd

### Registry

```bash
sudo tee /etc/systemd/system/dsh-collab-registry.service >/dev/null <<'EOF'
[Unit]
Description=DSH Collab Registry
After=network.target postgresql.service redis-server.service

[Service]
Type=simple
User=dsh-collab
Group=dsh-collab
WorkingDirectory=/opt/dsh-collab/spike/registry
EnvironmentFile=/etc/dsh-collab/registry.env
ExecStart=/usr/bin/node src/main.js
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF
```

### Data Gateway

```bash
sudo tee /etc/systemd/system/dsh-collab-gateway.service >/dev/null <<'EOF'
[Unit]
Description=DSH Collab Data Gateway
After=network.target dsh-collab-registry.service

[Service]
Type=simple
User=dsh-collab
Group=dsh-collab
WorkingDirectory=/opt/dsh-collab/spike/data-gateway
EnvironmentFile=/etc/dsh-collab/gateway.env
ExecStart=/usr/bin/node src/main.js
Restart=on-failure
RestartSec=2
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now dsh-collab-registry dsh-collab-gateway
```

检查：

```bash
systemctl status dsh-collab-registry --no-pager
systemctl status dsh-collab-gateway --no-pager
journalctl -u dsh-collab-registry -n 50 --no-pager
journalctl -u dsh-collab-gateway -n 50 --no-pager
```

## 11. Caddy TLS 与反向代理

把 DNS 的 A 记录指向 ECS 公网 IP：

```text
registry.example.com
data.example.com
```

编辑 `/etc/caddy/Caddyfile`：

```caddyfile
registry.example.com {
  reverse_proxy 127.0.0.1:8787
}

data.example.com {
  reverse_proxy 127.0.0.1:8790
}
```

```bash
sudo systemctl reload caddy
```

Caddy 会自动申请证书并处理 WebSocket 升级。Nginx 需要显式配置：

```nginx
proxy_http_version 1.1;
proxy_set_header Upgrade $http_upgrade;
proxy_set_header Connection "upgrade";
```

## 12. 健康检查

本机：

```bash
curl -fsS http://127.0.0.1:8787/health

# The gateway has no unauthenticated /health route. This request must carry
# both the namespace token and namespace; 404 means authentication passed and
# the gateway is alive, while 401 means the token/namespace is wrong.
curl -sS -o /dev/null -w '%{http_code}\n' \
  -H "Authorization: Bearer <NAMESPACE_TOKEN>" \
  -H "x-collab-namespace: org-quant" \
  http://127.0.0.1:8790/v1/datasets/nonexistent/manifest
```

通过 TLS：

```bash
curl -fsS https://registry.example.com/health
curl -fsS https://registry.example.com/metrics | head
curl -fsS -H "x-registry-token: $REGISTRY_TOKEN" \
  https://registry.example.com/v1/admin/overview
```

## 13. 客户端配置

在 DSH profile 的 `cordis.patch.yml` 中：

```yaml
- id: dsh-collab-sessions
  config:
    registryMode: remote
    registryUrl: https://registry.example.com
    registryOrgId: org-quant
    registryNamespace: org-quant
    registryToken: <REGISTRY_TOKEN>
    registryProof:
      type: token
      value: <NAMESPACE_TOKEN>
    registryDataUrl: https://data.example.com
    registryDataToken: <NAMESPACE_TOKEN>
    registryAutoRegister: true
    registryHeartbeatSeconds: 30
```

重启 DSH，新建协同会话后观察：

- registry 管理页出现该会话；
- Remote registry 面板出现会话；
- gateway manifest 可以读取已发布数据集。

## 14. 升级与回滚

```bash
# 本地重新打包
scripts/package-remote-stack.sh /tmp/dsh-collab-remote.tar.gz

# ECS
sudo systemctl stop dsh-collab-registry dsh-collab-gateway
sudo tar -xzf /tmp/dsh-collab-remote.tar.gz -C /opt
sudo chown -R dsh-collab:dsh-collab /opt/dsh-collab
sudo -u dsh-collab npm install --omit=dev \
  --prefix /opt/dsh-collab/spike/registry
psql "$DATABASE_URL" -f /opt/dsh-collab/spike/registry/schema.sql
sudo systemctl start dsh-collab-registry dsh-collab-gateway
```

回滚：

```bash
# 恢复上一份代码目录后
sudo systemctl restart dsh-collab-registry dsh-collab-gateway
```

数据库升级前先备份：

```bash
pg_dump "$DATABASE_URL" > backup-$(date +%F).sql
```

## 15. 多副本

单机 ECS 先单实例即可。需要多副本时：

- Registry 共用同一个 PostgreSQL/Redis；
- 运行多个 `dsh-collab-registry` 实例；
- Caddy 使用 `reverse_proxy 127.0.0.1:8787 127.0.0.1:8788`；
- 反向 WSS 按会话 owner 路由，Redis 保存存在性映射。

## 16. 安全清单

- 只开放 22/80/443；
- `REGISTRY_TOKEN`、`NAMESPACE_TOKEN` 使用强随机值；
- 文件权限 `0600`；
- Gateway 对共享目录只读；
- 管理页只通过 TLS 暴露，或在 Caddy 上加 IP 白名单；
- 定期备份 PostgreSQL；
- OIDC 生产环境固定 issuer/JWKS。
