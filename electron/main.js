const { app, BrowserWindow, ipcMain, net } = require("electron");

const { download } = require("electron-dl");

const fs = require("fs");
const path = require("path");

const TRUSTED_CERT = fs.readFileSync(
  path.join(__dirname, "../server/cert.pem"),
  "utf8",
);

function log(message) {
  const logFile = path.join(app.getPath("logs"), "electron.log");
  console.log("[DEBUG] ", message);
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(logFile, line);
}

async function createWindow() {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });

  const filter = {
    urls: ["https://myapp.test:3000/*"],
  };

  win.webContents.session.setCertificateVerifyProc((request, callback) => {
    if (
      request.hostname === "myapp.test" &&
      request.certificate.data.trim() === TRUSTED_CERT.trim()
    ) {
      callback(0);
    } else {
      callback(-3);
    }
  });

  await win.webContents.session.cookies.set({
    url: "https://myapp.test:3000",
    name: "myCookie",
    value: "myValue",
  });
  log("Set myCookie=myValue in session cookie store");

  win.webContents.session.webRequest.onBeforeSendHeaders(
    filter,
    (details, callback) => {
      details.requestHeaders.Authorization = "Bearer myToken";

      log(
        `REQUEST HEADERS:\n${JSON.stringify(details.requestHeaders, null, 2)}`,
      );

      callback({
        requestHeaders: details.requestHeaders,
      });
    },
  );

  win.webContents.session.webRequest.onSendHeaders(filter, (details) => {
    log(
      `FINAL SENT HEADERS:\n${JSON.stringify(details.requestHeaders, null, 2)}`,
    );
  });

  win.webContents.session.webRequest.onHeadersReceived(
    filter,
    async (details, callback) => {
      log(
        `RESPONSE HEADERS:\n${JSON.stringify(
          details.responseHeaders,
          null,
          2,
        )}`,
      );

      callback({
        responseHeaders: details.responseHeaders,
      });

      const cookies = await win.webContents.session.cookies.get({});
      log(
        `SESSION COOKIES AFTER RESPONSE:\n${JSON.stringify(cookies, null, 2)}`,
      );
    },
  );

  win.loadFile(path.join(__dirname, "index.html"));
}

ipcMain.handle("download-fetch", async () => {
  // Make sure to bind myapp.test to localhost in /etc/host
  const response = await net.fetch("https://myapp.test:3000/download");

  const text = await response.text();

  const savePath = path.join(app.getPath("downloads"), "fetch-response.txt");

  fs.writeFileSync(savePath, text);

  return { path: savePath, content: text };
});

ipcMain.handle("download-electron-dl", async (event) => {
  const win = BrowserWindow.fromWebContents(event.sender);

  const item = await download(win, "https://myapp.test:3000/download", {
    filename: "electron-dl-test.txt",
    saveAs: false,
  });

  const savePath = item.getSavePath();

  log(`ELECTRON-DL SAVED to  ${savePath}`);

  return savePath;
});

app.whenReady().then(createWindow);
