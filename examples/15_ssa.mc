// 两个分支定义 x，汇合点用 φ 选择版本。
int choose(int n) {
    int x;
    if (n > 0) {
        x = n + 1;
    } else {
        x = 1 - n;
    }
    return x * 2;
}

int main() {
    int sum = 0;
    for (int i = -2; i <= 2; ++i) {
        sum += choose(i);
    }
    print(sum);
    return sum;
}
