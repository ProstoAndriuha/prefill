import "./reader-polish.css";
import { useReaderController } from "./useReaderController";
import { ReaderView } from "./ReaderView";

export default function Reader(props: Parameters<typeof useReaderController>[0]) {
  const controller = useReaderController(props);
  return <ReaderView c={controller} />;
}
