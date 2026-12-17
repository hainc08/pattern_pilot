'use strict'
const path = require('path')
const express = require('express')
const cookieParser = require('cookie-parser')
const { createAccounts, AppError } = require('./services/accounts')
const { createDevices } = require('./services/devices')
const { createSettings } = require('./services/settings')
const { createAi } = require('./services/ai')
const { createMailer } = require('./lib/mailer')
const { createApiRouter } = require('./routes/api')
const { createWebRouter } = require('./routes/web')
const { createAdminRouter } = require('./routes/admin')
const { createWebKit } = require('./routes/webkit')

function createApp({ config, db, mailer, fetchImpl, sleep }) {
  mailer = mailer || createMailer(config.mail)
  const accounts = createAccounts({ db, config, mailer })
  const devices = createDevices({ db, config, accounts })
  const settings = createSettings({ db, config })
  const ai = createAi({ db, config, accounts, settings, fetchImpl, sleep })

  const app = express()
  app.set('trust proxy', 1)
  app.set('view engine', 'ejs')
  app.set('views', path.join(__dirname, '..', 'views'))
  app.disable('x-powered-by')
  app.use((req, res, next) => {
    res.set('X-Content-Type-Options', 'nosniff')
    res.set('Referrer-Policy', 'same-origin')
    res.set('X-Frame-Options', 'DENY')
    next()
  })

  app.use('/api/v1', createApiRouter({ config, accounts, devices, ai }))

  app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: '1d' }))
  app.use(cookieParser())
  app.use(express.urlencoded({ extended: false, limit: '100kb' }))
  const kit = createWebKit({ db, config, accounts })
  app.use(kit.middleware)
  app.use(kit.checkCsrf)
  app.use('/admin', createAdminRouter({ config, accounts, devices, settings, ai, kit, db }))
  app.use('/', createWebRouter({ config, accounts, devices, settings, kit, db }))

  app.use((req, res) => res.status(404).render('message', { title: 'Không tìm thấy trang', text: 'Đường dẫn không tồn tại.' }))
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).render('message', { title: 'Có lỗi', text: err.message })
    console.error('[web]', err)
    res.status(500).render('message', { title: 'Lỗi máy chủ', text: 'Đã có lỗi xảy ra. Vui lòng thử lại sau.' })
  })

  return { app, accounts, devices, settings, ai, mailer }
}

module.exports = { createApp }
