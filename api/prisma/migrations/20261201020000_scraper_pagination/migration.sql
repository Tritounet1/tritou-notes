-- Scraper pagination (next page link, pages followed).
ALTER TABLE "Scraper" ADD COLUMN     "max_pages" INTEGER NOT NULL DEFAULT 1,
ADD COLUMN     "next_page_selector" TEXT;
