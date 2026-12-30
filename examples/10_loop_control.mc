// 倒数，跳过 4，到 1 时提前退出
int count = 0;
for (int n = 6; n > 0; --n) {
    if (n == 4) continue;
    if (n == 1) break;
    print(n);
    count++;
}
print(count == 4);
