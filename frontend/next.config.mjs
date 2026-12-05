/** @type {import('next').NextConfig} */
export default {
  output: "standalone",
  compress: false, // keeps server-sent events unbuffered
};
