FROM node:24-alpine

WORKDIR /app
COPY package.json tsconfig.json ./
COPY migrations ./migrations
COPY supabase ./supabase
COPY src ./src
COPY viewer ./viewer
COPY electron ./electron
COPY tests ./tests

EXPOSE 4173

CMD ["node", "--test", "tests/*.test.ts"]
