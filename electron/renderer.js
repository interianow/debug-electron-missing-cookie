const output =
  document.getElementById(
    "output"
  );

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