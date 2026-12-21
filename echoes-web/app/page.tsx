import { Downloads } from "@/components/Downloads";
import { Hero, Nav } from "@/components/Hero";
import { Details, Footer, Setup } from "@/components/Sections";
import { Showcase } from "@/components/showcase/Showcase";
import { UpdateLog } from "@/components/UpdateLog";
import { getReleases } from "@/lib/getReleases";
import { ReleaseProvider } from "@/lib/useRelease";

export default async function Home() {
  return (
    <ReleaseProvider initial={await getReleases()}>
      <div className="orbs" aria-hidden="true"><i /><i /><i /></div>
      <Nav />
      <main className="flex-1">
        <Hero />
        <Showcase />
        <Details />
        <Setup />
        <UpdateLog />
        <Downloads />
      </main>
      <Footer />
    </ReleaseProvider>
  );
}
