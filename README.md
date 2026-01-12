# WorkHub Starter

## Quick Start

1) 環境変数を用意
```
cp .env.example .env
```

2) 依存関係をインストール
```
npm install
```

3) DB/MinIO を起動
```
docker compose up -d
```

4) マイグレーション適用
```
npm run db:migrate
```

5) 初期設定を投入（必須）
```
npm run db:seed
```

6) API を起動
```
npm run dev
```

7) ジョブスケジューラ起動（任意）
```
npm run jobs
```

## 管理画面（MVP+）
```
cd apps/admin
cp .env.example .env
npm install
npm run dev
```
デフォルトで `http://localhost:3001/admin` を開きます。

## Health Check
```
curl http://localhost:3000/health
curl http://localhost:3000/health/db
```
