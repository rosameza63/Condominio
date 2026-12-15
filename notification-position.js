(() => {
  function centerNotificationDialog(dialog) {
    if (!dialog?.open || !window.matchMedia('(max-width: 760px)').matches) return;

    const viewport = window.visualViewport;
    const update = () => {
      if (!dialog.open) return;
      const currentViewport = window.visualViewport;
      const visibleWidth = currentViewport?.width || document.documentElement.clientWidth || window.innerWidth;
      const visibleHeight = currentViewport?.height || window.innerHeight;
      const left = (currentViewport?.offsetLeft || 0) + visibleWidth / 2;
      const top = (currentViewport?.offsetTop || 0) + visibleHeight / 2;
      dialog.style.setProperty('position', 'fixed', 'important');
      dialog.style.setProperty('inset', 'auto', 'important');
      dialog.style.setProperty('left', `${left}px`, 'important');
      dialog.style.setProperty('top', `${top}px`, 'important');
      dialog.style.setProperty('right', 'auto', 'important');
      dialog.style.setProperty('bottom', 'auto', 'important');
      dialog.style.setProperty('margin', '0', 'important');
      dialog.style.setProperty('transform', 'translate(-50%, -50%)', 'important');
      dialog.style.setProperty('width', `${Math.max(220, Math.min(440, visibleWidth - 30))}px`, 'important');
      dialog.style.setProperty('max-height', `${Math.max(180, visibleHeight - 28)}px`, 'important');
    };
    const visualViewport = window.visualViewport;
    const cleanup = () => {
      visualViewport?.removeEventListener('resize', update);
      visualViewport?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
      dialog.removeEventListener('close', cleanup);
    };

    requestAnimationFrame(update);
    visualViewport?.addEventListener('resize', update);
    visualViewport?.addEventListener('scroll', update);
    window.addEventListener('resize', update);
    dialog.addEventListener('close', cleanup, { once: true });
  }

  window.portalCenterNotificationDialog = centerNotificationDialog;
})();
