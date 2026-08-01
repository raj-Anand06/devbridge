import { redirect } from "next/navigation";

export default async function WorkspaceIndexPage({
  params,
}: Readonly<{
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;

  redirect(`/w/${encodeURIComponent(slug)}/overview`);
}
