// fib(5) 中哪些子问题被重复计算？
int fib(int n) {
    if (n < 2) {
        return n;
    }
    int left = fib(n - 1);
    int right = fib(n - 2);
    return left + right;
}

int main() {
    int answer = fib(5);
    print(answer);
    return answer;
}
