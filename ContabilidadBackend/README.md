# Servicio contable de la UEPLV

GitHub Pages publica la aplicación desde `/Contabilidad/`. El servicio de Wix Headless aplica las reglas de `Contabilidad/engine.js` en el servidor y guarda las operaciones en Wix CMS. Las cinco colecciones de `collections.json` son privadas. Las credenciales se provisionan fuera del repositorio.

La sesión dura ocho horas y se revoca al cerrar sesión. La cuenta de estudiante puede modificar únicamente su empresa. La cuenta docente modifica su propia empresa y consulta los libros de las demás. El servidor verifica el identificador y una contraseña protegida con PBKDF2-SHA256 y sal individual. La tabla de sesiones conserva únicamente huellas de los tokens. Las credenciales, sesiones y tablas CMS carecen de acceso público directo.

La aplicación envía solicitudes JSON a `POST /api/contabilidad`. El inicio de sesión devuelve un token de portador y el listado de empresas. Las acciones `restore`, `load`, `save` y `logout` requieren ese token en el campo JSON `token` del cuerpo HTTPS. Cada escritura presenta un comando con identificador único y la revisión leída. El servidor valida el comando y reserva la siguiente revisión con una inserción exclusiva. Una repetición exacta del comando recupera el estado actual. Los cierres, correcciones y anulaciones quedan en el historial permanente.

## Compilación y despliegue

En este directorio ejecute `npm ci --ignore-scripts`, copie `env.example` a `.env.local`, ejecute `npm test` y `npm run build`. Para el despliegue, ejecute `python scripts/package.py <directorio-de-salida>` y publique los archivos de compilación y código fuente con el cargador de versiones de Wix Headless en el sitio de `wix.config.json`. El servicio utiliza las credenciales de ejecución suministradas por Wix.

Las escrituras utilizan una fila inmutable por comando. A partir de 32 operaciones, el servicio también guarda puntos de control que caben en un registro de Wix CMS. Debe supervisarse la cuota de almacenamiento del plan del sitio cuando aumente el número de empresas o movimientos.
