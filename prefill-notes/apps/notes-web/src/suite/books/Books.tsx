import "../../reading-motion.css";
import "./books.css";
import "./library-polish.css";
import { useBooksController } from "./useBooksController";
import { BooksView } from "./BooksView";

export default function Books(props: Parameters<typeof useBooksController>[0]) {
  const controller = useBooksController(props);
  return <BooksView c={controller} />;
}
