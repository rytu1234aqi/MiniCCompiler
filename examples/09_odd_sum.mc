// 跳过偶数，求 1 到 100 的奇数和
int main() {
    int sum = 0;

    for (int i = 1; i <= 100; i++) {
        if (i % 2 == 0) {
            continue;
        }
        sum += i;
    }

    print(sum);
    return 0;
}
