const {
  app,
  BrowserWindow,
  ipcMain,
  net
} = require("electron");

const { download } = require("electron-dl");

const fs = require("fs");
const path = require("path");

// TODO: paste cert.pem contents here
const TRUSTED_CERT = `-----BEGIN CERTIFICATE-----
MIIDCzCCAfOgAwIBAgIUCome0I+NNDApOMYzaVfgZc69uZUwDQYJKoZIhvcNAQEL
BQAwFTETMBEGA1UEAwwKbXlhcHAudGVzdDAeFw0yNjA2MDMwMjIyNTJaFw0yNzA2
MDMwMjIyNTJaMBUxEzARBgNVBAMMCm15YXBwLnRlc3QwggEiMA0GCSqGSIb3DQEB
AQUAA4IBDwAwggEKAoIBAQC8ISs5JxsOQ6TAgwW6Zp8zzz5qK/lGB8dUN0jeermA
tsDoPsZBYqqbH7B5vtBPUBWrpdExrTL5RzeM0904heVa9/BpP4p5JT3vwdNBnK2D
UI4OKsKzSg+Ok2PS0mMl7odla4Bo6CNqj5CHwwNXykiUF0yQiRPzGqFy6QuhmFiU
N61OgnfZptmRhIINXAlSNM5jFJ8xZ2ACn1xot0DsrN1fNyL1xlUb7cIYkVOpNWyb
G5LDstd7bexxnRTXG8t2I5xFEo+Z7eXTtK/5XXcrSWBZVBu135EiO7YZMiPz/Btt
y0L9JJcMeA+dGeaHMQSOqsrWsaE38b6ZeJTHci7NlhVFAgMBAAGjUzBRMB0GA1Ud
DgQWBBRehMOdcuZ6MCVT9bTsPHCnaHmUpTAfBgNVHSMEGDAWgBRehMOdcuZ6MCVT
9bTsPHCnaHmUpTAPBgNVHRMBAf8EBTADAQH/MA0GCSqGSIb3DQEBCwUAA4IBAQAb
G4h1MF3A2B7doTGDMTorAvx+e/yxzCb5OQK53joIvOxzP9B+hHfAb8DydLmD/3vu
cPOrHlUV1yIC8SM1y53iyu0Ctx16oHwtwng0MUGOVzhjp75CP8nNRnY7MNmEvkpw
JXigOYZQot7h499sZdvO4a2NW/HF6SVzpAErKGnfq8XTltnm7+D4YSfv7b07H0x/
boiHV2/CWEjk1PrDquOUah5Ju2BRz9T+NE91vHljupLHXjRaU52k4ydnmBcmY4D2
Jh8AWmvy7ctu21BYf14B/e35ZHdjBNMtFiFLevZqscP+iZVRShdtY6N920Gk63g1
BMAPvCes8i+mR4Psw//b
-----END CERTIFICATE-----`;

function log(message) {
  const logFile = path.join(app.getPath("logs"), "electron.log");
  console.log('[DEBUG] ', message)
  fs.mkdirSync(path.dirname(logFile), { recursive: true });
  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(logFile, line);
}

let enableSetCookie = false;

async function createWindow() {
  const win = new BrowserWindow({
    width: 800,
    height: 600,
    webPreferences: {
      preload: path.join(
        __dirname,
        "preload.js"
      )
    }
  });

  const filter = {
    urls: ["https://myapp.test:3000/*"]
  };

  win.webContents.session.setCertificateVerifyProc((request, callback) => {
    if (request.hostname === "myapp.test" && request.certificate.data.trim() === TRUSTED_CERT.trim()) {
      callback(0);
    } else {
      callback(-3);
    }
  });

  // ! THIS WILL FIX THE BUG !
  // await win.webContents.session.cookies.set({
  //   url: "https://myapp.test:3000",
  //   name: "myCookie",
  //   value: "myValue"
  // });
  // log("Set myCookie=myValue in session cookie store");

  win.webContents.session.webRequest.onBeforeSendHeaders(
    filter,
    (details, callback) => {
       log(" **** START onBeforeSendHeaders ****")
      details.requestHeaders.Cookie =
        "myCookie=myValue";

      details.requestHeaders.Authorization =
        "Bearer myToken";

      if (enableSetCookie) {
        details.requestHeaders["X-Enable-Set-Cookie"] = "true";
      }
      log(
        `REQUEST HEADERS:\n${JSON.stringify(
          details.requestHeaders,
          null,
          2
        )}`
      );

      callback({
        requestHeaders:
          details.requestHeaders
      });
    }
  );

  win.webContents.session.webRequest.onSendHeaders(
    filter,
    (details) => {
      log(
        `FINAL SENT HEADERS:\n${JSON.stringify(
          details.requestHeaders,
          null,
          2
        )}`
      );
    }
  );

  win.webContents.session.webRequest.onHeadersReceived(
    filter,
    async (details, callback) => {
      log(
        `RESPONSE HEADERS:\n${JSON.stringify(
          details.responseHeaders,
          null,
          2
        )}`
      );

      callback({
        responseHeaders:
          details.responseHeaders
      });

      const cookies = await win.webContents.session.cookies.get({});
      log(`SESSION COOKIES AFTER RESPONSE:\n${JSON.stringify(cookies, null, 2)}`);
    }
  );

  win.loadFile(
    path.join(
      __dirname,
      "index.html"
    )
  );
}

ipcMain.handle(
  "download-fetch",
  async () => {
    const response =
      await net.fetch(
        "https://myapp.test:3000/download"
      );

    const text =
      await response.text();

    const savePath = path.join(
      app.getPath("downloads"),
      "fetch-test.txt"
    );

    fs.writeFileSync(
      savePath,
      text
    );

    log(
      `FETCH DOWNLOAD SAVED ${savePath}`
    );

    return { path: savePath, content: text };
  }
);

ipcMain.handle(
  "download-electron-dl",
  async (event) => {
    const win =
      BrowserWindow.fromWebContents(
        event.sender
      );

    const item =
      await download(
        win,
        "https://myapp.test:3000/download",
        {
          filename:
            "electron-dl-test.txt",
          saveAs: false
        }
      );

    const savePath =
      item.getSavePath();

    log(
      `ELECTRON-DL SAVED ${savePath}`
    );

    return savePath;
  }
);

ipcMain.handle("set-enable-set-cookie", (_event, enabled) => {
  enableSetCookie = enabled;
  log(`enableSetCookie set to ${enabled}`);
});

app.whenReady().then(
  createWindow
);