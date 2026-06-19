const output =
  document.getElementById(
    "output"
  );

document
  .getElementById("enableSetCookieCheckbox")
  .addEventListener("change", (e) => {
    window.downloads.setEnableSetCookie(e.target.checked);
  });

document
  .getElementById("fetchBtn")
  .addEventListener(
    "click",
    async () => {
      try {
        const result =
          await window.downloads.fetchDownload();

        output.textContent =
          `Fetch saved to:\n${result.path}\n\nContent:\n${result.content}`;
      } catch (err) {
        output.textContent = `Fetch error:\n${err.message}`;
      }
    }
  );
document
  .getElementById("browserfetchBtn")
  .addEventListener(
    "click",
    async () => {
      try {
        const result =
          await fetch("https://myapp.test:3000/download");
        // const headers = await result.headers()
        const json = await result.text()

        output.textContent =
          `\nContent:\n${json}`;
      } catch (err) {
        output.textContent = `Fetch error:\n${err.message}`;
      }
    }
  );

document
  .getElementById("dlBtn")
  .addEventListener(
    "click",
    async () => {
      try {
        const path =
          await window.downloads.electronDlDownload();

        output.textContent =
          `electron-dl saved to:\n${path}`;
      } catch (err) {
        output.textContent = `electron-dl error:\n${err.message}`;
      }
    }
  );