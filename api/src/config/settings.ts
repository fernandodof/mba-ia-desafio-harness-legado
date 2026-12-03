// Sem validação de banco: serviços importam isto nos testes, sem .env.
export const settings = {
  uploadDir: process.env.UPLOAD_DIR || '/tmp/balcao/uploads',
  webOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
  // getters: lidos na hora do uso, porque o .env pode ser carregado depois deste módulo
  get port() {
    return process.env.PORT || 4000
  },
  get jwtSecret() {
    return process.env.JWT_SECRET || 'dev-secret'
  },
  get databaseUrl() {
    return process.env.DATABASE_URL
  },
  get triageIntervalMs() {
    return Number(process.env.TRIAGE_INTERVAL_MS || 2000)
  },
  get aiMode() {
    return process.env.AI_MODE
  },
  get openaiApiKey() {
    return process.env.OPENAI_API_KEY
  },
}
