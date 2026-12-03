// Sem validação de banco: serviços importam isto nos testes, sem .env.
export const settings = {
  uploadDir: process.env.UPLOAD_DIR || '/tmp/balcao/uploads',
  webOrigin: process.env.CORS_ORIGIN || 'http://localhost:5173',
}
