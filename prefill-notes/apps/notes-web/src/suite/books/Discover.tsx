import { useDiscoverController } from "./useDiscoverController";
import { DiscoverView } from "./DiscoverView";
export { LibraryIllustration, cachedCover, rememberCover, EditionCover } from "./discover-tools";

export function Discover(props: Parameters<typeof useDiscoverController>[0]) {
  const controller = useDiscoverController(props);
  return <DiscoverView c={controller} />;
}
