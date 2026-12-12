(function () {
  var a = document.getElementById('backHomeLink');
  if (a && !location.pathname.startsWith('/convert')) {
    a.setAttribute('href', '/');
  }
})();
