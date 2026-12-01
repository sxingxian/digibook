// Runs before first paint (a blocking script in <head>) so the saved theme never flashes. A file, not inline, so the
// Content-Security-Policy can stay script-src 'self'. Same key as packages/ui/src/theme.ts.
try{var t=localStorage.getItem("db-theme");if(t==="light"||t==="dark")document.documentElement.dataset.theme=t}catch(e){}
