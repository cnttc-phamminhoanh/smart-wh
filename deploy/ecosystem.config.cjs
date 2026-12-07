// Cấu hình PM2 cho API khi chạy trên server.
// Dùng: pm2 startOrReload /srv/smart-wh/app/deploy/ecosystem.config.cjs --update-env && pm2 save
//
// Ý chính:
// - API chỉ nghe 127.0.0.1:4005 (không lộ ra ngoài, nginx chuyển tiếp vào).
// - File cấu hình bí mật nằm ngoài thư mục code: /srv/smart-wh/conf/api.env
//   (nhờ biến DOTENV_CONFIG_PATH, app tự đọc file này thay vì api/.env).

module.exports = {
  apps: [
    {
      name: 'smart-wh-api',
      cwd: '/srv/smart-wh/app/api',
      script: 'src/server.mjs',
      instances: 1,
      exec_mode: 'fork',
      autorestart: true,
      max_memory_restart: '512M',
      kill_timeout: 5000,
      env: {
        NODE_ENV: 'production',
        API_HOST: '127.0.0.1',
        PORT: 4005,
        DOTENV_CONFIG_PATH: '/srv/smart-wh/conf/api.env',
      },
      out_file: '/srv/smart-wh/logs/api-out.log',
      error_file: '/srv/smart-wh/logs/api-error.log',
      time: true,
    },
  ],
};
