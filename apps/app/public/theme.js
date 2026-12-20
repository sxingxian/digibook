// Runs before first paint (a blocking script in <head>) so the saved theme never flashes. A file, not inline, so the
// Content-Security-Policy can stay script-src 'self'. Same key as packages/ui/src/theme.ts. It also sets the status bar
// colour to match a theme picked in the app (the theme-color tags above this script follow the device otherwise).
try{var t=localStorage.getItem("db-theme");if(t==="light"||t==="dark"){document.documentElement.dataset.theme=t;document.querySelectorAll('meta[name="theme-color"]').forEach(function(m){m.content=t==="light"?"#FAFAF7":"#0A0B10"})}}catch(e){}
