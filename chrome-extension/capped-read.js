// Shared by the background (a PDF on the web) and the popup (one on the person's disk).
// Same limit as the embed script's for a file it is handed
// CF: embed/src/mount.ts
const DOCUMENT_SIZE_CAP_BYTES = 150 * 1024 * 1024;

// Reads chunk by chunk, so that a file over the limit is never held whole, whatever size it announces.
const readCapped = async ({ response, onChunk }) => {
  const refuse = async () => {
    await response.body.cancel().catch(() => {});
    throw new Error('The document is too large');
  };

  if (Number(response.headers.get('content-length')) > DOCUMENT_SIZE_CAP_BYTES) {
    await refuse();
  }

  let receivedBytes = 0;

  for await (const chunk of response.body.values({ preventCancel: true })) {
    receivedBytes += chunk.length;

    if (receivedBytes > DOCUMENT_SIZE_CAP_BYTES) {
      // The loop still holds the stream here: it lets go of it on the way out
      break;
    }

    onChunk(chunk);
  }

  if (receivedBytes > DOCUMENT_SIZE_CAP_BYTES) {
    await refuse();
  }
};
