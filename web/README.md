# web

Giao diện Angular 22 (trang Share, trang View, LivePlayer). Xem [README gốc](../README.md) để build và chạy.

- Dev có hot reload: `npm start` → http://localhost:4200/share (`/ws` proxy sang Spring Boot ở 47080, xem `proxy.conf.json`)
- Build: `npm run build` → `dist/web/browser`, được Maven chép vào `signaling` khi `package`
