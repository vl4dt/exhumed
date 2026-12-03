// Vite `?raw` imports: the file text as a string.
declare module '*.json?raw' {
  const text: string;
  export default text;
}

// Same for the committed report-text golden files.
declare module '*.txt?raw' {
  const text: string;
  export default text;
}
