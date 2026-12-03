import { app } from './http/app'
import { settings } from './config/settings'

const port = settings.port

app.listen(port, () => {
  console.log(`API rodando em http://localhost:${port}`)
})
