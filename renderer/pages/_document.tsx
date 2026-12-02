import { Html, Head, Main, NextScript } from "next/document";

// Aplica el tema guardado antes del primer pintado (evita el destello blanco/oscuro).
const NO_FLASH = `(function(){try{
var p={theme:'system',accent:'green',textSize:'md',reduceMotion:false};
try{var r=localStorage.getItem('jabem-prefs');if(r){var s=JSON.parse(r);for(var k in s)p[k]=s[k];}}catch(e){}
var dark=p.theme==='dark'||(p.theme==='system'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);
var d=document.documentElement;
d.setAttribute('data-theme',dark?'dark':'light');
d.setAttribute('data-accent',p.accent);
d.setAttribute('data-motion',p.reduceMotion?'reduced':'full');
d.style.fontSize={sm:'14px',md:'16px',lg:'18px'}[p.textSize]||'16px';
}catch(e){}})();`;

export default function Document() {
  return (
    <Html lang="es">
      <Head />
      <body>
        <script dangerouslySetInnerHTML={{ __html: NO_FLASH }} />
        <Main />
        <NextScript />
      </body>
    </Html>
  );
}
