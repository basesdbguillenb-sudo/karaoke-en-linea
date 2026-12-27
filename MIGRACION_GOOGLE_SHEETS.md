# Migración Completa a Google Sheets + Google Apps Script (`Karaoke_SaaS_DB`)

Este sistema cuenta con un motor de base de datos completo sobre **Google Sheets + Google Apps Script** con respaldo automático sin interrupciones (**cero caídas**).

## 1. Hoja de Cálculo Vinculada

- **Nombre:** `Karaoke_SaaS_DB`
- **ID:** `1vP53et5Mcjy3uKFTx2xIehHFeIhx2FO1HksfcftRmI0`
- **Enlace directo:** https://docs.google.com/spreadsheets/d/1vP53et5Mcjy3uKFTx2xIehHFeIhx2FO1HksfcftRmI0/edit

Las 5 tablas del sistema se crean y sincronizan automáticamente como pestañas dentro de `Karaoke_SaaS_DB`:
1. `usuarios` (`id`, `usuario`, `password`, `rol`, `dias_asignados`, `tarifa_diaria`, `fecha_activacion`)
2. `salas` (`id`, `codigo_sala`, `creado_en`, `cliente_id`)
3. `lista_reproduccion` (`id`, `sala_id`, `youtube_url`, `titulo`, `posicion`, `estado`, `puntuacion`, `creado_en`, `cantante`)
4. `historial_canciones` (`id`, `cliente_id`, `youtube_url`, `titulo`, `fecha`, `cantante`)
5. `log_ingresos` (`id`, `usuario`, `evento`, `fecha`)

---

## 2. Pasos para Activar el Google Apps Script (2 minutos)

1. Abre tu hoja **`Karaoke_SaaS_DB`** en Google Sheets.
2. En el menú superior, haz clic en **Extensiones > Apps Script**.
3. Borra cualquier función vacía (`myFunction`) que aparezca y pega **todo el contenido** del archivo [`google-apps-script/Code.gs`](./google-apps-script/Code.gs).
4. Guarda el proyecto (**Ctrl + S** o ícono del disquete).
5. En la barra superior del editor de Apps Script, asegúrate de que esté seleccionada la función **`instalarYMigrarTodo`** y haz clic en **▶ Ejecutar**:
   - La primera vez Google te pedirá autorizar permisos en tu propia cuenta (`Revisar permisos` > elige tu cuenta > `Configuración avanzada` > `Ir a proyecto...` > `Permitir`).
   - En ~3 segundos creará las 5 pestañas con formato seguro de texto (`@` para proteger contraseñas numéricas como `1234` o `0123`) y copiará los **709 registros** desde Supabase sin alterar ni borrar nada en Supabase.
6. Haz clic arriba a la derecha en **Implementar > Nueva implementación**:
   - Haz clic en el ícono de engranaje ⚙️ junto a "Selecciona el tipo" y elige **Aplicación web**.
   - **Ejecutar como:** `Yo` (tu correo).
   - **Quién tiene acceso:** `Cualquier persona` *(indispensable para que la pantalla de TV y los celulares conecten sin bloqueo)*.
   - Haz clic en **Implementar** y copia la **URL de aplicación web** (termina en `/exec`).

---

## 3. Conectar la URL `/exec` al Sistema Next.js

Tienes dos formas (puedes usar ambas):

### Opción A: Permanente en Vercel / `.env.local` (Recomendado para Producción)
Agrega la variable de entorno en **Vercel > Settings > Environment Variables** (y en tu `.env.local`):

```env
NEXT_PUBLIC_GOOGLE_SCRIPT_URL=https://script.google.com/macros/s/TU_ID_AQUI/exec
GOOGLE_SCRIPT_URL=https://script.google.com/macros/s/TU_ID_AQUI/exec
```

### Opción B: Activación inmediata desde el Panel Administrativo
1. Entra al **Panel Administrativo** de Karaoke SaaS.
2. En la columna izquierda verás la nueva tarjeta **"📊 Motor Google Sheets"**.
3. Pega tu URL `https://script.google.com/macros/s/.../exec` y presiona **Conectar Google Script**.
4. También dispones del botón **🔄 Migrar / Sincronizar 5 Tablas a Sheet** por si deseas volver a sincronizar los datos desde el panel en cualquier momento.
