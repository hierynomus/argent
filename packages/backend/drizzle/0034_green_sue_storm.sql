CREATE TABLE "price_history" (
	"kind" text NOT NULL,
	"symbol" text NOT NULL,
	"date" date NOT NULL,
	"price" numeric(30, 12) NOT NULL,
	CONSTRAINT "price_history_kind_symbol_date_pk" PRIMARY KEY("kind","symbol","date")
);
