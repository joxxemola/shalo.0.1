# Calendario de Adviento · Para Salo

Calendario interactivo de **31 días** (1 al 31 de diciembre) con el mismo estilo visual de **Shalo** (vino oscuro, dorado y rosa).

## Características
- **Desbloqueo día a día:** cada casilla se habilita automáticamente al llegar su fecha en diciembre (y muestra cuenta regresiva para el siguiente día).
- **Memoria automática:** guarda en el navegador (`localStorage`) los días que Salomé ya abrió y muestra la barra de progreso (`X de 31 abiertos`).
- **Fotos opcionales sin errores:** si aún no has subido la foto de un día, simplemente se muestra la tarjeta con el mensaje (sin íconos rotos).
- **Navegación fluida:** botones *Anterior / Siguiente* dentro de cada tarjeta y soporte de teclado (`←`, `→`, `Esc`).
- **Botón para reiniciar:** en el pie de página puedes volver a cerrar todos los días si lo necesitas.

## Cómo agregar tus fotos y mensajes
1. **Fotos:** súbelas a la carpeta `calendario-adviento/fotos/` con los nombres:
   - `dia-01.jpg`, `dia-02.jpg`, ..., `dia-31.jpg`
2. **Activar la foto en el día:** abre `index.html`, busca el día en el arreglo `DIAS` y cambia `foto: ""` por `foto: "fotos/dia-XX.jpg"`.
3. **Textos:** en el mismo arreglo `DIAS` puedes editar título, mensaje y nota extra de cada día.

## Ideas para personalizar cada día
- **Recuerdos y fotos:** primera foto juntos, un viaje o paseo favorito, una foto graciosa, un pantallazo de una conversación bonita.
- **Frases y cartas:** 3 cosas que amas de ella, por qué estás orgulloso de ella, un chiste interno, una promesa sencilla para el próximo año.
- **Vales reales:** un helado o postre, una noche de película elegida por ella, un abrazo sin prisa, una cita por café o chocolate caliente.
- **Canciones:** canciones que te recuerdan a ella o una mini playlist para escuchar juntos.
- **Retos tiernos:** *"mándame una foto de hoy"*, *"dime 3 lugares que quieres visitar el próximo año"*, *"elige qué cenamos la próxima vez"*.
- **Días clave:** *Día 7* (velitas), *Día 24* (carta de Nochebuena) y *Día 25* (carta final + enlace al árbol de **Navidad 3D**).
