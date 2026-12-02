// Vite `?raw` imports: the file text as a string.
declare module '*.json?raw' {
  const text: string;
  export default text;
}
