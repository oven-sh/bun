"use on demand";

export const enum CommandType {
  COM_QUIT = 1,
  COM_QUERY = 3,
  COM_STMT_PREPARE = 22,
  COM_STMT_EXECUTE,
  COM_STMT_CLOSE = 25,
}
