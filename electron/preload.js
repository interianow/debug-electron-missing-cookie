const {
  contextBridge,
  ipcRenderer
} = require("electron");

contextBridge.exposeInMainWorld(
  "downloads",
  {
    fetchDownload: () =>
      ipcRenderer.invoke(
        "download-fetch"
      ),

    electronDlDownload: () =>
      ipcRenderer.invoke(
        "download-electron-dl"
      ),

    setEnableSetCookie: (enabled) =>
      ipcRenderer.invoke(
        "set-enable-set-cookie",
        enabled
      )
  }
);