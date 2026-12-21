import { Downloads } from "@/components/Downloads";
import { Hero, Nav } from "@/components/Hero";
import { Features, Footer, Privacy } from "@/components/Sections";
import { Story } from "@/components/Story";

export default function Home() {
  return (
    <>
      <Nav />
      <main className="flex-1">
        <Hero />
        <Story />
        <Features />
        <Privacy />
        <Downloads />
      </main>
      <Footer />
    </>
  );
}
