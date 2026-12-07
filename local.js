// Stands in for the claude.ai runtime so the export buttons work as ordinary downloads.
window.claude = {
  async use(name) {
    if (name !== "downloads") return null;
    return {
      async save({ filename, data }) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([data]));
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      },
    };
  },
};
