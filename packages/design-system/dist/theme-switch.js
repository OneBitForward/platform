(function(){"use strict";var K="ob-theme",V=["light","dark","system"],d=document,r=d.documentElement;
function get(){try{var t=localStorage.getItem(K);return t==="light"||t==="dark"?t:"system"}catch(e){return"system"}}
function sync(v){var l=d.querySelectorAll(".ob-theme-switch input[type=radio]");for(var i=0;i<l.length;i++)l[i].checked=l[i].value===v}
function set(v){if(V.indexOf(v)===-1)return;if(v==="system")r.removeAttribute("data-theme");else r.setAttribute("data-theme",v);try{if(v==="system")localStorage.removeItem(K);else localStorage.setItem(K,v)}catch(e){}sync(v)}
d.addEventListener("change",function(e){var t=e.target;if(t instanceof HTMLInputElement&&t.type==="radio"&&t.closest(".ob-theme-switch"))set(t.value)});
addEventListener("storage",function(e){if(e.key===K||e.key===null){var v=get();if(v==="system")r.removeAttribute("data-theme");else r.setAttribute("data-theme",v);sync(v)}});
if(d.readyState==="loading")d.addEventListener("DOMContentLoaded",function(){sync(get())});else sync(get())})();
