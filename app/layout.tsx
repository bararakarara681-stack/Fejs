import "@fontsource-variable/manrope";
import "./style.css";
export const metadata = {
  title: "Fejs · Proportio Studio",
  description: "Obsługa leadów Proportio Studio",
};
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pl">
      <body>{children}</body>
    </html>
  );
}
