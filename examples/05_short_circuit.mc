// 右侧表达式不应被执行
int x = 0;
bool ok = x != 0 && 10 / x > 1;
bool safe = x == 0 || 10 / x > 1;
