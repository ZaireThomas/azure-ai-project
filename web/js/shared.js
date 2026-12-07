/**
 * What the portal's script and the dashboard's script have in common.
 *
 * Each page loads this file first and then its own script (portal.js or
 * dashboard.js), which can use everything declared here.
 */

const BYTES_PER_KILOBYTE = 1024;
const BYTES_PER_MEGABYTE = 1024 * 1024;

// The Material Symbols icon for each device type. The keys are the values of
// the portal's device dropdown.
const ICON_NAME_BY_DEVICE_TYPE = {
  phone: "smartphone",
  desktop: "desktop_windows",
  laptop: "laptop",
  tablet: "tablet",
  other: "devices_other",
};

/** A file size in words, for example "340 KB" or "2.5 MB". */
function formatFileSize(sizeInBytes) {
  if (sizeInBytes < BYTES_PER_MEGABYTE) {
    const wholeKilobytes = Math.round(sizeInBytes / BYTES_PER_KILOBYTE);
    const atLeastOneKilobyte = Math.max(1, wholeKilobytes);
    return atLeastOneKilobyte + " KB";
  }
  const megabytes = sizeInBytes / BYTES_PER_MEGABYTE;
  return megabytes.toFixed(1) + " MB";
}

/** The response's body as an object, or an empty object if it is not JSON. */
async function readJsonBody(response) {
  try {
    return await response.json();
  } catch {
    return {};
  }
}
