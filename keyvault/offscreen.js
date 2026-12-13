chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || message?.type !== 'wipe-clipboard') return;
  const box = document.getElementById('clip');
  box.value = ' ';
  box.select();
  sendResponse(document.execCommand('copy'));
});
