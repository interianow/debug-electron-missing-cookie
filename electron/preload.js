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
      )
  }
);