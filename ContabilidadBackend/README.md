# Servicio contable de la UEPLV

GitHub Pages publica la aplicación desde `/Contabilidad/`. El servicio de Wix Headless aplica las reglas de `Contabilidad/engine.js` en el servidor y guarda las operaciones en Wix CMS. Las colecciones de `collections.json` son privadas. Las credenciales se provisionan fuera del repositorio.

La sesión dura ocho horas y se revoca al cerrar sesión. La cuenta de estudiante puede modificar únicamente su empresa. La cuenta docente modifica su propia empresa y consulta los libros de las demás. El servidor verifica el identificador y una contraseña protegida con PBKDF2-SHA256 y sal individual. La tabla de sesiones conserva únicamente huellas de los tokens. Las credenciales, sesiones y tablas CMS carecen de acceso público directo.

La aplicación envía solicitudes JSON a `POST /api/contabilidad`. El inicio de sesión devuelve un token de portador y el listado de empresas. Las acciones `restore`, `load`, `save` y `logout` requieren ese token en el campo JSON `token` del cuerpo HTTPS. Cada escritura presenta un comando con identificador único y la revisión leída. El servidor valida el comando y reserva la siguiente revisión con una inserción exclusiva. Una repetición exacta del comando recupera el estado actual. Los cierres, correcciones y anulaciones quedan en el historial permanente.

## Compilación y despliegue

En este directorio ejecute `npm ci --ignore-scripts`, copie `env.example` a `.env.local`, ejecute `npm test` y `npm run build`. Para el despliegue, ejecute `python scripts/package.py <directorio-de-salida>` y publique los archivos de compilación y código fuente con el cargador de versiones de Wix Headless en el sitio de `wix.config.json`. El servicio utiliza las credenciales de ejecución suministradas por Wix.

Las escrituras utilizan una fila inmutable por comando. A partir de 32 operaciones, el servicio también guarda puntos de control que caben en un registro de Wix CMS. Debe supervisarse la cuota de almacenamiento del plan del sitio cuando aumente el número de empresas o movimientos.

## Facturación electrónica SRI

El servicio maneja facturas nacionales con IVA. La operación `sriSubmit` transmite exclusivamente el XML firmado de una venta vigente al servicio oficial de recepción en el ambiente elegido. Antes de transmitir, comprueba el identificador de la venta, la clave de acceso, el emisor, el comprador, el número fiscal, la fecha, los artículos, sus cantidades y los importes de la factura. El SRI realiza la validación de la firma y del certificado.

La recepción y la autorización son operaciones independientes. `sriStatus` consulta el servicio oficial de autorización y `sriReceipt` lee el registro fiscal de la empresa. El XML autorizado se devuelve solo cuando la autorización del SRI corresponde exactamente a la venta. Un corte de conexión conserva el envío como incierto. La recuperación requiere consultar la clave de acceso y confirmar el reenvío. Los XML enviados admiten un máximo de 240 KiB. Las cuentas pueden transmitir únicamente documentos de su propia empresa.

El diagnóstico docente `sriConnectivity` comprueba la disponibilidad de los cuatro WSDL mediante GET. Las pruebas unitarias ejercitan SOAP con respuestas locales. Los ambientes oficiales y formatos de los mensajes están documentados en la [ficha técnica del SRI](https://www.sri.gob.ec/facturacion-electronica).
