/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./index.html"],
  theme: {
    extend: {
      colors: {
        candy: {
          50: "#F2FAFF",
          100: "#E0F2FE",
          200: "#BAE6FD",
          300: "#7DD3FC",
          400: "#38BDF8",
          500: "#0EA5E9",
          900: "#0C4A6E",
        },
        ink: "#1E293B",
      },
      fontFamily: {
        round: ["Quicksand", "sans-serif"],
        display: ["Baloo 2", "Quicksand", "sans-serif"],
      },
      boxShadow: {
        candy: "0 20px 60px -15px rgba(125,211,252,.55)",
        card: "0 12px 32px -12px rgba(12,74,110,.18)",
      },
    },
  },
  plugins: [],
};
