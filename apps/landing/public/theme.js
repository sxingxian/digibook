// Landing page: dark unless the visitor chose light. Runs before first paint; a file, not inline, for the CSP.
try{var t=localStorage.getItem("db-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}
// The first screen stays hidden until its entrance starts (landing.ts), so it never shows, vanishes and shows again.
if(!matchMedia("(prefers-reduced-motion: reduce)").matches)document.documentElement.dataset.enter="";
