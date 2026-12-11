import { buildApp } from './app'
import { loadConfig } from './config'

async function main(): Promise<void> {
  const config = loadConfig()
  const { app, db } = await buildApp(config)
  const close = async (signal: string) => {
    app.log.info({ signal }, 'shutting down')
    try {
      await app.close()
      db.close()
    } finally {
      process.exit(0)
    }
  }
  process.on('SIGINT', () => void close('SIGINT'))
  process.on('SIGTERM', () => void close('SIGTERM'))

  try {
    await app.listen({ host: config.host, port: config.port })
    app.log.info(`Nest is running at http://${config.host}:${config.port}`)
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

void main()
