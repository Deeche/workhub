# WorkHub Starter 推奨スタック（MVP固定）

MVP開始時点で以下の構成に固定する。

| 項目 | 推奨案 | 他の案 | 選定理由 |
|---|---|---|---|
| Runtime / 言語 | Node.js 20 LTS + TypeScript | Node.js 18, Python, Go | 開発速度と型整合性のバランスが良い。 |
| APIフレームワーク | Fastify | Express, NestJS | 軽量でバリデーションが強く、MVPに向く。 |
| 管理画面 | Next.js（App Router + Route Handlers） | React + Vite, Remix | 管理画面用APIの実装とAPIキー注入が簡単。 |
| OpenAPI/型 | openapi-typescript | swagger-codegen, openapi-generator | `openapi.yaml` からの型生成が軽量で運用しやすい。 |
| DB | PostgreSQL 15 | PostgreSQL 14 | 仕様に合致し、安定性と機能のバランスが良い。 |
| ORM/SQL | Drizzle + drizzle-kit | Prisma, Knex, Flyway | DDL/SQLに寄せやすく、仕様駆動に合う。 |
| Storage | AWS SDK v3 (S3互換) | MinIO SDK直利用 | 本番S3/ローカルMinIOの両対応が容易。 |
| Scheduler | node-cron | bullmq, systemd cron | 日次/週次の要件に最小構成で対応可能。 |
| Mail | nodemailer (SMTP) | SES SDKのみ | SMTP標準に合わせやすく、SES拡張も可能。 |
| Test | Vitest + supertest/undici | Jest + supertest | 高速でセットアップが軽い。 |
| Integration | docker-compose (Postgres + MinIO) | Testcontainers | チーム共有と再現性が高い。 |
| デプロイ/運用 | Docker Compose（単一ホスト） | Kubernetes, ECS/Fargate | MVP開始時点で固定しやすい。 |
| Tooling | ESLint + Prettier + Docker | Biome, no formatter | 導入が容易で標準的。 |
